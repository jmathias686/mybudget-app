import { addDays, daysInMonth, monthOf, parseISO } from './dates'
import { projectMonth } from './projections'
import { amountInMonth, nextOccurrence } from './recurrence'
import type { Allocation, Bucket, Cents, HouseholdDoc, ISODate, Ownership, PlanDoc, Transaction, YearMonth } from './schema'
import { scopedAmount, type Scope, type SplitContext } from './splits'

/**
 * The Money plan: every dollar of income goes to
 *   Bills (regular expenses incl. loan repayments) → Savings (goals & investments) → Spending money (each person's and a shared
 *   pot, for everyday/one-off spending) → whatever is left is "Not yet planned" (aim for $0; negative = planned more than earned).
 */
export interface MoneyLine {
  bucket: Bucket
  /** Average per month over the period (scoped to the selected person view). */
  amount: Cents
  /** Regular transfers into this goal/pot that are still running (for editing). */
  series: Allocation[]
  /** Spending pots: whose money it is – a person id or 'shared'. */
  owner?: string
}

export interface MoneyPlan {
  income: Cents
  incomeByPerson: Record<string, Cents>
  bills: Cents
  savings: { total: Cents; goals: MoneyLine[]; /** Scheduled transfers into investment accounts. */ invested: Cents }
  spending: { total: Cents; pots: MoneyLine[] }
  notPlanned: Cents
}

const ownerOf = (o: Ownership) => (o.type === 'joint' ? 'shared' : o.personId)

/** The Money plan averaged per month over `months` (one month, or the 12 months of a financial year). */
export function moneyPlan(plan: PlanDoc, household: HouseholdDoc, months: YearMonth[], scope: Scope, ctx: SplitContext, today: ISODate): MoneyPlan {
  const n = Math.max(1, months.length)
  const figures = months.map((m) => projectMonth(plan, household, m, scope, ctx))
  const avg = (pick: (f: (typeof figures)[number]) => number) => Math.round(figures.reduce((s, f) => s + pick(f), 0) / n)
  const incomeByPerson: Record<string, Cents> = {}
  for (const f of figures) for (const [p, v] of Object.entries(f.incomeByPerson)) incomeByPerson[p] = (incomeByPerson[p] ?? 0) + v
  for (const p of Object.keys(incomeByPerson)) incomeByPerson[p] = Math.round(incomeByPerson[p] / n)

  // Still has a transfer to come (an old part ended by "change from" drops out).
  const running = (a: Allocation) => {
    const next = nextOccurrence(a.schedule, addDays(today, 1))
    return next !== null && (!a.schedule.endDate || next <= a.schedule.endDate)
  }
  const line = (bucket: Bucket): MoneyLine => ({
    bucket,
    amount: avg((f) => f.byBucket[bucket.id] ?? 0),
    series: plan.allocations.filter((a) => a.bucketId === bucket.id && running(a)),
    owner: bucket.kind === 'spending' ? ownerOf(bucket.ownership) : undefined,
  })
  const live = household.buckets.filter((b) => !b.archived)
  const goals = live.filter((b) => b.kind !== 'spending').map(line)
  const pots = live.filter((b) => b.kind === 'spending').map(line)
  const income = avg((f) => f.income)
  const bills = avg((f) => f.expenses)
  const savingsTotal = avg((f) => f.savings)
  const spendingTotal = avg((f) => f.spending)
  const invested = savingsTotal - goals.reduce((s, g) => s + g.amount, 0)
  return {
    income,
    incomeByPerson,
    bills,
    savings: { total: savingsTotal, goals, invested },
    spending: { total: spendingTotal, pots },
    notPlanned: income - bills - savingsTotal - spendingTotal,
  }
}

export interface PotStatus {
  owner: string
  buckets: Bucket[]
  planned: Cents
  spent: Cents
  left: Cents
  /** Spread over the rest of the month. */
  perDay: Cents
}

/**
 * Spending money this month per owner: planned (transfers into their spending pots) vs one-off spending so far – a person's
 * personal one-off expenses draw their pot, joint one-off expenses draw the shared pot. Bills don't count here.
 */
export function spendingMoney(
  plan: PlanDoc,
  household: HouseholdDoc,
  oneOffs: Transaction[],
  today: ISODate,
  scope: Scope,
  ctx: SplitContext,
): PotStatus[] {
  const month = monthOf(today)
  const { y, m, d } = parseISO(today)
  const daysLeft = daysInMonth(y, m) - d + 1
  const pots = household.buckets.filter((b) => !b.archived && b.kind === 'spending')
  const owners = [...household.people.map((p) => p.id), 'shared']
  const out: PotStatus[] = []
  for (const owner of owners) {
    const buckets = pots.filter((b) => ownerOf(b.ownership) === owner)
    const ownership: Ownership = owner === 'shared' ? { type: 'joint', split: { method: 'household-default' } } : { type: 'personal', personId: owner }
    const planned = plan.allocations
      .filter((a) => buckets.some((b) => b.id === a.bucketId))
      .reduce((s, a) => s + scopedAmount(amountInMonth(a, month), a.ownership, scope, ctx), 0)
    const spent = oneOffs
      .filter((t) => t.type === 'expense' && monthOf(t.date) === month && t.date <= today && ownerOf(t.ownership) === owner)
      .reduce((s, t) => s + scopedAmount(t.amount, t.ownership, scope, ctx), 0)
    if (buckets.length === 0 && planned === 0) continue
    if (scopedAmount(100, ownership, scope, ctx) === 0) continue
    const left = planned - spent
    out.push({ owner, buckets, planned, spent, left, perDay: Math.floor(Math.max(0, left) / daysLeft) })
  }
  return out
}
