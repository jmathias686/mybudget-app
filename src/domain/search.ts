import { formatDate, monthOf } from './dates'
import { formatMoney } from './money'
import type { HouseholdDoc, LedgerDoc, PlanDoc, YearMonth } from './schema'
import { seriesAmount, seriesName, SERIES_KINDS, SERIES_LABEL, rootId, type SeriesItem } from './scheduled'

export type SearchGroup = 'Transactions' | 'Regular items' | 'Goals' | 'Accounts' | 'Categories' | 'Loans'

export interface SearchResult {
  key: string
  group: SearchGroup
  icon: string
  title: string
  detail: string
  /** Route (with query) to open. */
  to: string
  /** Financial year the result lives in (switch to it before opening). */
  fy?: number
}

const PER_GROUP = 8
const norm = (s: string) => s.toLowerCase()

/** Every word typed must appear somewhere in the item's text (names, notes, amounts like "45.50" or "45"). */
const matcher = (query: string) => {
  const words = norm(query).split(/\s+/).filter(Boolean)
  return (text: string) => {
    const t = norm(text)
    return words.length > 0 && words.every((w) => t.includes(w))
  }
}

const qs = (params: Record<string, string>) => new URLSearchParams(params).toString()

/** Searches transactions, regular items, goals, accounts, categories and loans across every financial year. */
export function searchAll(
  query: string,
  household: HouseholdDoc,
  plans: Record<number, PlanDoc>,
  ledgers: Record<YearMonth, LedgerDoc | undefined>,
  fyOfDate: (date: string) => number,
): SearchResult[] {
  const q = query.trim()
  if (q.length < 2) return []
  const match = matcher(q)
  const cat = (id?: string) => household.categories.find((c) => c.id === id)
  const account = (id?: string) => household.accounts.find((a) => a.id === id)
  const person = (id?: string) => household.people.find((p) => p.id === id)
  const out: SearchResult[] = []
  const take = (list: SearchResult[]) => out.push(...list.slice(0, PER_GROUP))

  const tx: SearchResult[] = []
  for (const month of Object.keys(ledgers).sort().reverse())
    for (const t of [...(ledgers[month]?.transactions ?? [])].sort((a, b) => b.date.localeCompare(a.date))) {
      const text = [t.description, t.notes, cat(t.categoryId)?.name, account(t.accountId)?.name, person(t.paidBy)?.name, (t.amount / 100).toFixed(2), t.date].join(' ')
      if (!match(text)) continue
      tx.push({
        key: `tx:${t.id}`,
        group: 'Transactions',
        icon: t.type === 'income' ? '💰' : t.type === 'savings' ? '🏦' : t.type === 'transfer' ? '↔️' : '💸',
        title: t.description || cat(t.categoryId)?.name || 'Entry',
        detail: `${formatDate(t.date)} · ${formatMoney(t.amount)}${cat(t.categoryId) ? ` · ${cat(t.categoryId)!.name}` : ''}`,
        to: `/transactions?${qs({ q: t.description || cat(t.categoryId)?.name || '', month: monthOf(t.date) })}`,
        fy: fyOfDate(t.date),
      })
    }
  take(tx)

  const seen = new Set<string>()
  const series: SearchResult[] = []
  for (const plan of Object.values(plans).sort((a, b) => b.fy - a.fy))
    for (const kind of SERIES_KINDS)
      for (const item of (plan[kind] ?? []) as SeriesItem[]) {
        const name = seriesName(kind, item, household)
        const text = [name, item.notes, cat((item as { categoryId?: string }).categoryId)?.name, (seriesAmount(kind, item) / 100).toFixed(2), SERIES_LABEL[kind]].join(' ')
        const chain = `${kind}:${rootId(item)}`
        if (!match(text) || seen.has(chain)) continue
        seen.add(chain)
        series.push({
          key: `series:${plan.fy}:${item.id}`,
          group: 'Regular items',
          icon: '🔁',
          title: name,
          detail: `${SERIES_LABEL[kind]} · ${formatMoney(seriesAmount(kind, item))} ${item.schedule.frequency}`,
          to: `/recurring?${qs({ q: name })}`,
          fy: plan.fy,
        })
      }
  take(series)

  take(household.buckets.filter((g) => match(g.name)).map((g) => ({ key: `goal:${g.id}`, group: 'Goals' as const, icon: '🎯', title: g.name, detail: g.archived ? 'Archived goal' : 'Goal', to: '/goals' })))
  take(household.accounts.filter((a) => match(`${a.name} ${a.institution ?? ''}`)).map((a) => ({ key: `acc:${a.id}`, group: 'Accounts' as const, icon: '💳', title: a.name, detail: a.institution ?? 'Account', to: '/accounts' })))
  take(
    household.categories
      .filter((c) => match(`${c.name} ${c.group}`))
      .map((c) => ({ key: `cat:${c.id}`, group: 'Categories' as const, icon: c.icon ?? '🏷️', title: c.name, detail: `${c.group} – see its transactions`, to: `/transactions?${qs({ category: c.id, month: 'all', recurring: '1' })}` })),
  )
  take(household.loans.filter((l) => match(`${l.name} ${l.lender ?? ''}`)).map((l) => ({ key: `loan:${l.id}`, group: 'Loans' as const, icon: '🏠', title: l.name, detail: l.lender ?? 'Loan', to: '/mortgage' })))
  return out
}
