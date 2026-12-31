import { fyRange } from './dates'
import { repaymentIssues, type RepaymentIssue } from './loans'
import { occurrences } from './recurrence'
import { defaultPayer, rootId, SERIES_KINDS, seriesAmount, seriesName, type SeriesItem, type SeriesKind } from './scheduled'
import type { Allocation, HouseholdDoc, IncomeSource, ISODate, LedgerDoc, PlanDoc, RecurringItem, TransferSeries, YearMonth } from './schema'
import { JOINT_PAYER } from './schema'

export type HealthFix =
  | { type: 'loan'; fy: number; loanId: string; from: ISODate }
  | { type: 'remove-exceptions'; fy: number; kind: SeriesKind; itemId: string; dates: ISODate[] }
  | { type: 'remove-series'; fy: number; kind: SeriesKind; itemId: string }

export interface HealthIssue {
  key: string
  area: 'Loan repayments' | 'Duplicates' | 'Edits on removed dates' | 'Missing links'
  title: string
  detail: string
  fix?: { label: string; action: HealthFix; confirm: string }
  /** Where to look at it (route + search text). */
  open?: { to: string; q: string }
  loanIssue?: RepaymentIssue
}

const OPEN = '9999-12-31'
const spanOf = (i: SeriesItem) => ({ start: i.schedule.startDate, end: i.schedule.endDate ?? OPEN })
const overlap = (a: { start: string; end: string }, b: { start: string; end: string }) => a.start <= b.end && b.start <= a.end

/** What makes two series "the same thing": what it's for, where it's paid from/to, amount and frequency. */
function signature(kind: SeriesKind, i: SeriesItem): string {
  const base = `${kind}|${seriesAmount(kind, i)}|${i.schedule.frequency}`
  switch (kind) {
    case 'incomes':
      return `${base}|${(i as IncomeSource).personId}|${(i as IncomeSource).categoryId ?? ''}`
    case 'recurring':
      return `${base}|${(i as RecurringItem).categoryId}|${defaultPayer(kind, i)}`
    case 'allocations':
      return `${base}|${(i as Allocation).bucketId}|${defaultPayer(kind, i)}`
    case 'transfers':
      return `${base}|${(i as TransferSeries).fromAccountId}|${(i as TransferSeries).toAccountId}`
  }
}

/** Checks the data for problems the app can explain and (mostly) fix in one tap. Pure – fixes are applied by the caller. */
export function checkHealth(
  household: HouseholdDoc,
  plans: Record<number, PlanDoc>,
  ledgers: Record<YearMonth, LedgerDoc | undefined>,
  today: ISODate,
): HealthIssue[] {
  const out: HealthIssue[] = []
  const fyStartMonth = household.settings.fyStartMonth
  const catIds = new Set(household.categories.map((c) => c.id))
  const accountIds = new Set(household.accounts.map((a) => a.id))
  const goalIds = new Set(household.buckets.map((g) => g.id))
  const peopleIds = new Set(household.people.map((p) => p.id))
  const loanSeriesIds = new Set(household.loans.flatMap((l) => [l.repaymentSeriesId, l.id]))

  for (const plan of Object.values(plans).sort((a, b) => a.fy - b.fy)) {
    const fy = plan.fy
    const range = fyRange(fy, fyStartMonth)

    // 1. Loan repayments counted twice / missing / off their dates.
    for (const issue of repaymentIssues(household, plans, plan, range, today)) {
      out.push({
        key: `loan:${fy}:${issue.loan.id}`,
        area: 'Loan repayments',
        title: `${issue.loan.name} repayments need fixing in FY${String(fy).slice(2)}`,
        detail: 'Counted twice, missing or not on the repayment dates – see the preview.',
        fix: { label: 'Fix repayments', action: { type: 'loan', fy, loanId: issue.loan.id, from: issue.from }, confirm: '' },
        loanIssue: issue,
      })
    }

    for (const kind of SERIES_KINDS) {
      const items = (plan[kind] ?? []) as SeriesItem[]

      // 2. Two series that are the same thing running at the same time (not parts of one chain, not loan repayments).
      const groups = new Map<string, SeriesItem[]>()
      for (const i of items) {
        if (kind === 'recurring' && ((i as RecurringItem).loanId || loanSeriesIds.has(i.id) || loanSeriesIds.has(rootId(i)))) continue
        const sig = signature(kind, i)
        groups.set(sig, [...(groups.get(sig) ?? []), i])
      }
      for (const list of groups.values()) {
        const sorted = [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        for (let x = 0; x < sorted.length; x++)
          for (let y = x + 1; y < sorted.length; y++) {
            const [a, b] = [sorted[x], sorted[y]]
            if (rootId(a) === rootId(b) || !overlap(spanOf(a), spanOf(b))) continue
            const name = seriesName(kind, b, household)
            out.push({
              key: `dup:${fy}:${a.id}:${b.id}`,
              area: 'Duplicates',
              title: `“${seriesName(kind, a, household)}” and “${name}” look like the same ${kind === 'incomes' ? 'income' : 'item'}`,
              detail: `Same amount, frequency and category, running at the same time in FY${String(fy).slice(2)} – so it’s counted twice.`,
              fix: {
                label: `Remove “${name}”`,
                action: { type: 'remove-series', fy, kind, itemId: b.id },
                confirm: `Remove “${name}” (the one added later) from the FY${String(fy).slice(2)} plan? “${seriesName(kind, a, household)}” stays.`,
              },
              open: { to: '/recurring', q: name },
            })
          }
      }

      // 3. Per-occurrence edits on dates that are no longer in the schedule (e.g. after changing the start date).
      for (const i of items) {
        const orphans = Object.keys(i.exceptions ?? {}).filter((d) => occurrences(i.schedule, d, d).length === 0)
        if (orphans.length === 0) continue
        const phantom = orphans.filter((d) => i.exceptions![d].date && !i.exceptions![d].skip)
        const name = seriesName(kind, i, household)
        out.push({
          key: `exc:${fy}:${i.id}`,
          area: 'Edits on removed dates',
          title: `“${name}” has ${orphans.length} edit${orphans.length === 1 ? '' : 's'} for dates that are no longer scheduled`,
          detail: phantom.length
            ? `${phantom.length} of them still add${phantom.length === 1 ? 's' : ''} a payment that isn’t in the schedule any more.`
            : 'They have no effect any more and can be cleaned up.',
          fix: {
            label: 'Clean up',
            action: { type: 'remove-exceptions', fy, kind, itemId: i.id, dates: orphans },
            confirm: `Remove ${orphans.length} old edit${orphans.length === 1 ? '' : 's'} from “${name}”?${phantom.length ? ' Payments only added by them stop counting.' : ''}`,
          },
          open: { to: '/recurring', q: name },
        })
      }

      // 4. Links to things that no longer exist.
      for (const i of items) {
        const missing: string[] = []
        const r = i as Partial<RecurringItem & IncomeSource & Allocation & TransferSeries>
        if (r.categoryId && !catIds.has(r.categoryId)) missing.push('category')
        if (r.accountId && !accountIds.has(r.accountId)) missing.push('account')
        if (r.fromAccountId && !accountIds.has(r.fromAccountId)) missing.push('from account')
        if (r.toAccountId && !accountIds.has(r.toAccountId)) missing.push('to account')
        if (r.bucketId && !goalIds.has(r.bucketId)) missing.push('goal')
        if (r.personId && !peopleIds.has(r.personId)) missing.push('person')
        if (r.paidBy && r.paidBy !== JOINT_PAYER && !peopleIds.has(r.paidBy)) missing.push('payer')
        if (missing.length === 0) continue
        const name = seriesName(kind, i, household)
        out.push({
          key: `ref:${fy}:${i.id}`,
          area: 'Missing links',
          title: `“${name}” points to a ${missing.join(', ')} that no longer exists`,
          detail: 'Open it and choose a new one so it’s grouped and counted correctly.',
          open: { to: '/recurring', q: name },
        })
      }
    }
  }

  for (const ledger of Object.values(ledgers)) {
    for (const t of ledger?.transactions ?? []) {
      const missing: string[] = []
      if (t.categoryId && !catIds.has(t.categoryId)) missing.push('category')
      if (t.accountId && !accountIds.has(t.accountId)) missing.push('account')
      if (t.toAccountId && !accountIds.has(t.toAccountId)) missing.push('to account')
      if (t.bucketId && !goalIds.has(t.bucketId)) missing.push('goal')
      if (t.paidBy !== JOINT_PAYER && !peopleIds.has(t.paidBy)) missing.push('payer')
      if (missing.length === 0) continue
      out.push({
        key: `tx:${t.id}`,
        area: 'Missing links',
        title: `“${t.description || 'Entry'}” on ${t.date} points to a ${missing.join(', ')} that no longer exists`,
        detail: 'Open it and choose a new one.',
        open: { to: '/transactions', q: t.description },
      })
    }
  }
  return out
}
