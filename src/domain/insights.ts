import { addDays, daysInMonth, fyRange, monthEnd, monthOf, parseISO } from './dates'
import { sum } from './money'
import { actualMonth, totalFigures, type FyMonthRow, type MonthFigures } from './projections'
import { annualise, effectiveOccurrences } from './recurrence'
import {
  defaultPayer,
  lineOf,
  rootId,
  seriesName,
  SERIES_KINDS,
  type ScheduledEntry,
  type SeriesItem,
  type SeriesKind,
} from './scheduled'
import type { Bucket, Cents, HouseholdDoc, ISODate, PlanDoc, RecurringItem, Transaction, YearMonth } from './schema'
import type { Scope, SplitContext } from './splits'

// ---------- Series summaries (Recurring tab) ----------

export type SeriesStatus = 'active' | 'upcoming' | 'ended'

export interface SeriesSummary {
  kind: SeriesKind
  item: SeriesItem
  fy: number
  name: string
  amount: Cents
  /** Average per month / per year at the current amount (0 / amount for one-off schedules). */
  monthly: Cents
  annual: Cents
  next: ISODate | null
  status: SeriesStatus
  payer: string
  /** Earlier amounts in the same chain (oldest first), when the amount has changed. */
  history: Array<{ from: ISODate; amount: Cents }>
  previousAmount: Cents | null
  /** Past occurrences of an estimate series this FY that haven't been confirmed yet. */
  needsConfirm: ISODate[]
  /** Loan this series pays, if any. */
  loanId?: string
  /** A later member of the same chain with a different amount (e.g. a price rise already scheduled). */
  upcomingChange?: { from: ISODate; amount: Cents }
}

export function seriesStatus(item: SeriesItem, today: ISODate): SeriesStatus {
  if (item.schedule.endDate && item.schedule.endDate < today) return 'ended'
  if (item.schedule.startDate > today) return 'upcoming'
  return 'active'
}

/** Summaries of every series in the FY plan, with amount history across all plans. */
export function summariseSeries(
  plans: Record<number, PlanDoc>,
  fy: number,
  household: HouseholdDoc,
  today: ISODate,
): SeriesSummary[] {
  const plan = plans[fy]
  if (!plan) return []
  const { start: fyStart, end: fyEnd } = fyRange(fy, household.settings.fyStartMonth)
  const all = Object.values(plans)
  const out: SeriesSummary[] = []
  for (const kind of SERIES_KINDS) {
    for (const item of (plan[kind] ?? []) as SeriesItem[]) {
      const line = lineOf(kind, item)
      const root = rootId(item)
      const chain = all
        .flatMap((p) => (p[kind] ?? []) as SeriesItem[])
        .filter((x) => rootId(x) === root)
        .sort((a, b) => a.schedule.startDate.localeCompare(b.schedule.startDate))
      const history: Array<{ from: ISODate; amount: Cents }> = []
      for (const x of chain) {
        const amt = lineOf(kind, x).amount
        if (history.at(-1)?.amount !== amt) history.push({ from: x.schedule.startDate, amount: amt })
      }
      const idx = history.findIndex((h) => h.amount === line.amount && h.from <= item.schedule.startDate)
      const previousAmount = history.length > 1 && idx > 0 ? history[idx - 1].amount : null
      const [next] = effectiveOccurrences(line, today, addDays(today, 400))
      const needsConfirm = item.estimate
        ? effectiveOccurrences(line, fyStart, today < fyEnd ? today : fyEnd)
            .filter((o) => !o.exception || (o.exception.amount === undefined && !o.exception.skip))
            .map((o) => o.originalDate)
        : []
      const once = item.schedule.frequency === 'once'
      const annual = once ? line.amount : annualise(line.amount, item.schedule.frequency)
      out.push({
        kind,
        item,
        fy,
        name: seriesName(kind, item, household),
        amount: line.amount,
        monthly: once ? 0 : Math.round(annual / 12),
        annual,
        next: next?.date ?? null,
        status: seriesStatus(item, today),
        payer: defaultPayer(kind, item),
        history,
        previousAmount,
        needsConfirm,
        loanId:
          (kind === 'recurring' ? (item as RecurringItem).loanId : undefined) ??
          household.loans.find((l) => l.repaymentSeriesId && (l.repaymentSeriesId === item.id || l.repaymentSeriesId === root))?.id,
      })
    }
  }
  return out
}

/**
 * One row per chain (series split by "change from a date" share a root): the member in effect today, else the next
 * upcoming one, else the last ended one. Avoids double counting while a price change is scheduled.
 */
export function collapseChains(list: SeriesSummary[], today: ISODate): SeriesSummary[] {
  const groups = new Map<string, SeriesSummary[]>()
  for (const s of list) {
    const key = `${s.kind}:${rootId(s.item)}`
    groups.set(key, [...(groups.get(key) ?? []), s])
  }
  return [...groups.values()].map((members) => {
    const sorted = [...members].sort((a, b) => a.item.schedule.startDate.localeCompare(b.item.schedule.startDate))
    const chosen =
      sorted.find((m) => m.status === 'active') ?? sorted.find((m) => m.status === 'upcoming') ?? sorted[sorted.length - 1]
    const later = sorted.find((m) => m.item.schedule.startDate > chosen.item.schedule.startDate && m.amount !== chosen.amount)
    return later && later.item.schedule.startDate > today
      ? { ...chosen, next: chosen.next ?? later.next, upcomingChange: { from: later.item.schedule.startDate, amount: later.amount } }
      : chosen
  })
}

// ---------- Safe to spend ----------

export interface SafeToSpend {
  month: YearMonth
  income: Cents
  bills: Cents
  billsDue: Cents
  savings: Cents
  spent: Cents
  safe: Cents
  daysLeft: number
  perDay: Cents
}

/**
 * For the current month: income (received + due) − regular bills (paid + due) − savings & investing (done + due)
 * − one-off spending so far.
 */
export function safeToSpend(
  oneOffs: Transaction[],
  scheduled: ScheduledEntry[],
  household: HouseholdDoc,
  today: ISODate,
  scope: Scope,
  ctx: SplitContext,
): SafeToSpend {
  const month = monthOf(today)
  const inMonth = (d: ISODate) => monthOf(d) === month
  const sched = scheduled.filter((e) => !e.skipped && inMonth(e.date))
  const oneOffMonth = oneOffs.filter((t) => inMonth(t.date))
  const all = actualMonth([...oneOffMonth, ...sched.map((e) => e.tx)], household, month, scope, ctx)
  const billsFig = actualMonth(sched.filter((e) => e.kind === 'recurring').map((e) => e.tx), household, month, scope, ctx)
  const dueFig = actualMonth(sched.filter((e) => e.kind === 'recurring' && e.date > today).map((e) => e.tx), household, month, scope, ctx)
  const spentFig = actualMonth(oneOffMonth.filter((t) => t.type === 'expense'), household, month, scope, ctx)
  const safe = all.income - all.expenses - all.savings
  const daysLeft = daysInMonth(parseISO(today).y, parseISO(today).m) - parseISO(today).d + 1
  return {
    month,
    income: all.income,
    bills: billsFig.expenses,
    billsDue: dueFig.expenses,
    savings: all.savings,
    spent: spentFig.expenses,
    safe,
    daysLeft,
    perDay: Math.floor(Math.max(0, safe) / daysLeft),
  }
}

// ---------- Category budgets ----------

export interface BudgetStatus {
  categoryId: string
  budget: Cents
  spent: Cents
  projected: Cents
  pct: number
  status: 'ok' | 'warn' | 'over'
}

/**
 * Spending vs monthly limit per category (household level). For the current month the projection adds bills still due
 * and extends one-off spending at its current daily pace.
 */
export function budgetStatuses(
  budgets: Record<string, Cents>,
  oneOffs: Transaction[],
  scheduled: ScheduledEntry[],
  month: YearMonth,
  today: ISODate,
): BudgetStatus[] {
  const isCurrent = month === monthOf(today)
  const isPast = monthEnd(month) < today
  const upTo = isPast ? monthEnd(month) : today
  const byCat = (txs: Transaction[]) => {
    const out: Record<string, Cents> = {}
    for (const t of txs) if (t.type === 'expense' && t.categoryId) out[t.categoryId] = (out[t.categoryId] ?? 0) + t.amount
    return out
  }
  const inMonth = (d: ISODate) => monthOf(d) === month
  const oneOff = byCat(oneOffs.filter((t) => inMonth(t.date) && t.date <= upTo))
  const sched = scheduled.filter((e) => !e.skipped && inMonth(e.date))
  const schedDone = byCat(sched.filter((e) => e.date <= upTo).map((e) => e.tx))
  const schedDue = byCat(sched.filter((e) => e.date > upTo).map((e) => e.tx))
  const { d } = parseISO(today)
  const dim = daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)))
  return Object.entries(budgets)
    .filter(([, budget]) => budget > 0)
    .map(([categoryId, budget]) => {
      const spent = (oneOff[categoryId] ?? 0) + (schedDone[categoryId] ?? 0)
      const pace = isCurrent && d < dim ? Math.round(((oneOff[categoryId] ?? 0) / d) * (dim - d)) : 0
      const projected = isPast ? spent : spent + (schedDue[categoryId] ?? 0) + pace
      const status: BudgetStatus['status'] = spent > budget ? 'over' : projected > budget ? 'warn' : 'ok'
      return { categoryId, budget, spent, projected, pct: spent / budget, status }
    })
    .sort((a, b) => b.pct - a.pct)
}

// ---------- Trends ----------

export interface CategoryComparison {
  categoryId: string
  current: Cents
  previous: Cents
  avg3: Cents
}

/** Spending per category: selected month vs the month before vs the average of the 3 months before. */
export function compareMonths(rows: FyMonthRow[], month: YearMonth, before: FyMonthRow[] = []): CategoryComparison[] {
  const all = [...before, ...rows]
  const i = all.findIndex((r) => r.month === month)
  if (i < 0) return []
  const prev = all[i - 1]?.actual
  const last3 = all.slice(Math.max(0, i - 3), i).map((r) => r.actual)
  const cats = new Set([
    ...Object.keys(all[i].actual.expensesByCategory),
    ...(prev ? Object.keys(prev.expensesByCategory) : []),
    ...last3.flatMap((f) => Object.keys(f.expensesByCategory)),
  ])
  return [...cats]
    .map((categoryId) => ({
      categoryId,
      current: all[i].actual.expensesByCategory[categoryId] ?? 0,
      previous: prev?.expensesByCategory[categoryId] ?? 0,
      avg3: last3.length ? Math.round(sum(last3.map((f) => f.expensesByCategory[categoryId] ?? 0)) / last3.length) : 0,
    }))
    .sort((a, b) => b.current - a.current || b.avg3 - a.avg3)
}

// ---------- End-of-FY projection ----------

export interface EofyProjection {
  toDate: MonthFigures
  remaining: { income: Cents; bills: Cents; discretionary: Cents; savings: Cents }
  total: { income: Cents; expenses: Cents; savings: Cents; net: Cents }
  /** Average monthly one-off (discretionary) spending used for the remaining months. */
  discretionaryPerMonth: Cents
  goals: Array<{ bucket: Bucket; now: Cents; projected: Cents; target?: Cents }>
  categories: Array<{ categoryId: string; toDate: Cents; projected: Cents; annualBudget: Cents }>
}

/**
 * Actuals to today + the plan for the rest of the FY. One-off spending for the remaining months is estimated from the
 * average of completed months this FY (or the category budgets if there is no history yet).
 */
export function projectEofy(
  plan: PlanDoc,
  household: HouseholdDoc,
  months: YearMonth[],
  oneOffs: Transaction[],
  scheduled: ScheduledEntry[],
  goalBalances: Map<string, Cents>,
  today: ISODate,
  scope: Scope,
  ctx: SplitContext,
): EofyProjection {
  const current = monthOf(today)
  const done = scheduled.filter((e) => !e.skipped && e.date <= today).map((e) => e.tx)
  const due = scheduled.filter((e) => !e.skipped && e.date > today)
  const pastOneOffs = oneOffs.filter((t) => t.date <= today)
  const toDate = totalFigures(months.filter((m) => m <= current).map((m) => actualMonth([...pastOneOffs, ...done], household, m, scope, ctx)))

  const completed = months.filter((m) => monthEnd(m) < today)
  const oneOffSpend = (m: YearMonth) => actualMonth(pastOneOffs.filter((t) => t.type === 'expense'), household, m, scope, ctx)
  const discretionaryByCat: Record<string, Cents> = {}
  for (const m of completed)
    for (const [c, v] of Object.entries(oneOffSpend(m).expensesByCategory)) discretionaryByCat[c] = (discretionaryByCat[c] ?? 0) + v
  if (completed.length) for (const c of Object.keys(discretionaryByCat)) discretionaryByCat[c] = Math.round(discretionaryByCat[c] / completed.length)
  else for (const [c, b] of Object.entries(plan.categoryBudgets ?? {})) discretionaryByCat[c] = b
  const discretionaryPerMonth = sum(Object.values(discretionaryByCat))

  const future = months.filter((m) => m > current)
  const { d } = parseISO(today)
  const dim = daysInMonth(parseISO(today).y, parseISO(today).m)
  const restOfMonth = months.includes(current) ? (dim - d) / dim : 0
  const monthsLeft = future.length + restOfMonth

  const dueFig = totalFigures(months.map((m) => actualMonth(due.map((e) => e.tx), household, m, scope, ctx)))
  const remaining = {
    income: dueFig.income,
    bills: dueFig.expenses,
    discretionary: Math.round(discretionaryPerMonth * monthsLeft),
    savings: dueFig.savings,
  }
  const expenses = toDate.expenses + remaining.bills + remaining.discretionary
  const income = toDate.income + remaining.income
  const savings = toDate.savings + remaining.savings

  const goals = household.buckets
    .filter((b) => !b.archived && b.kind !== 'spending')
    .map((bucket) => {
      const now = goalBalances.get(bucket.id) ?? bucket.openingBalance
      const toCome = sum(due.filter((e) => e.tx.type === 'savings' && e.tx.bucketId === bucket.id).map((e) => e.amount))
      return { bucket, now, projected: now + toCome, target: bucket.target }
    })

  const cats = new Set([...Object.keys(toDate.expensesByCategory), ...Object.keys(plan.categoryBudgets ?? {})])
  const dueByCat = dueFig.expensesByCategory
  const categories = [...cats]
    .map((categoryId) => ({
      categoryId,
      toDate: toDate.expensesByCategory[categoryId] ?? 0,
      projected:
        (toDate.expensesByCategory[categoryId] ?? 0) + (dueByCat[categoryId] ?? 0) + Math.round((discretionaryByCat[categoryId] ?? 0) * monthsLeft),
      annualBudget: (plan.categoryBudgets?.[categoryId] ?? 0) * 12,
    }))
    .sort((a, b) => b.projected - a.projected)

  return {
    toDate,
    remaining,
    total: { income, expenses, savings, net: income - expenses },
    discretionaryPerMonth,
    goals,
    categories,
  }
}
