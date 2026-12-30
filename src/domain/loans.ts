import { addDays, fyRange } from './dates'
import { repaymentDates } from './mortgage'
import { rootId } from './scheduled'
import type { HouseholdDoc, ISODate, Loan, PlanDoc, RecurringItem } from './schema'
import { JOINT_PAYER } from './schema'

export const MORTGAGE_CATEGORY_ID = 'cat-mortgage'

/** The plan's repayment series for a loan, including later "change from a date" parts and carried-over copies. */
export function loanSeries(loan: Loan, plans: Record<number, PlanDoc>, plan: PlanDoc): RecurringItem[] {
  if (!loan.repaymentSeriesId) return []
  const linked = Object.values(plans)
    .flatMap((p) => p.recurring)
    .find((r) => r.id === loan.repaymentSeriesId)
  const root = linked ? rootId(linked) : loan.repaymentSeriesId
  return plan.recurring
    .filter((r) => r.id === loan.repaymentSeriesId || rootId(r) === root)
    .sort((a, b) => a.schedule.startDate.localeCompare(b.schedule.startDate))
}

export interface RepaymentGap {
  loan: Loan
  /** First repayment that should count this FY. */
  expectedFrom: ISODate
  /** First repayment currently counted (null = none at all). */
  countedFrom: ISODate | null
  wrongCategory: boolean
}

/** Anchor for the repayment cycle: the loan's repayment date, else the existing series start, else the balance date. */
export function repaymentAnchor(loan: Loan, series: RecurringItem[]): ISODate {
  return loan.repaymentStartDate ?? series[0]?.schedule.startDate ?? loan.balanceAsOf
}

/**
 * Loans whose repayments aren't fully counted as expenses in this FY plan (none, or only from a later date),
 * or are filed under a category other than the loan's.
 */
export function repaymentGaps(household: HouseholdDoc, plans: Record<number, PlanDoc>, plan: PlanDoc, today: ISODate): RepaymentGap[] {
  const { start, end } = fyRange(plan.fy, household.settings.fyStartMonth)
  const out: RepaymentGap[] = []
  for (const loan of household.loans) {
    if (loan.archived || loan.countRepayments === false) continue
    const series = loanSeries(loan, plans, plan)
    const from = loan.countRepaymentsFrom && loan.countRepaymentsFrom > start ? loan.countRepaymentsFrom : start
    if (from > end || from > today) continue
    const [expectedFrom] = repaymentDates(repaymentAnchor(loan, series), loan.repaymentFrequency, from, addDays(from, 40))
    if (!expectedFrom || expectedFrom > end) continue
    const countedFrom = series[0]?.schedule.startDate ?? null
    const category = loan.categoryId ?? MORTGAGE_CATEGORY_ID
    const wrongCategory = series.some((s) => s.categoryId !== category)
    if (countedFrom === null || countedFrom > expectedFrom || wrongCategory)
      out.push({ loan, expectedFrom, countedFrom, wrongCategory })
  }
  return out
}

export function desiredSeries(loan: Loan): Omit<RecurringItem, 'id' | 'schedule' | 'createdAt' | 'createdBy' | 'updatedAt' | 'updatedBy'> {
  return {
    name: `${loan.name} repayment`,
    categoryId: loan.categoryId ?? MORTGAGE_CATEGORY_ID,
    amount: loan.repayment,
    ownership:
      loan.ownership.type === 'joint'
        ? { type: 'joint', split: { method: 'household-default' } }
        : { type: 'personal', personId: loan.ownership.personId },
    paidBy: loan.paidBy ?? (loan.ownership.type === 'joint' ? JOINT_PAYER : loan.ownership.personId),
    accountId: loan.accountId,
  }
}

/**
 * Makes the FY plan count every repayment from `from`: fills the gap before the existing series (linked into its chain),
 * or creates the series if there is none, and files every part under the loan's category.
 * Returns the updated plan and the loan's (possibly new) repayment series id.
 */
export function repairRepayments(
  plan: PlanDoc,
  plans: Record<number, PlanDoc>,
  loan: Loan,
  from: ISODate,
  newId: () => string,
  t: { actor: string; now: string },
): { plan: PlanDoc; seriesId: string | undefined } {
  const series = loanSeries(loan, plans, plan)
  const anchor = repaymentAnchor(loan, series)
  const [first] = repaymentDates(anchor, loan.repaymentFrequency, from, addDays(from, 40))
  const base = desiredSeries(loan)
  const stamp = { createdAt: t.now, createdBy: t.actor, updatedAt: t.now, updatedBy: t.actor }
  const category = base.categoryId
  let recurring = plan.recurring.map((r) => (series.some((s) => s.id === r.id) && r.categoryId !== category ? { ...r, categoryId: category, ...stamp, createdAt: r.createdAt, createdBy: r.createdBy } : r))

  const earliest = series[0]
  if (series.length === 0) {
    if (!first) return { plan: { ...plan, recurring }, seriesId: loan.repaymentSeriesId }
    const id = newId()
    recurring = [...recurring, { ...base, id, schedule: { frequency: loan.repaymentFrequency, startDate: first }, ...stamp }]
    return { plan: { ...plan, recurring }, seriesId: id }
  }
  if (first && first < earliest.schedule.startDate) {
    recurring = [
      ...recurring,
      {
        ...base,
        id: newId(),
        copiedFrom: rootId(earliest),
        schedule: { frequency: loan.repaymentFrequency, startDate: first, endDate: addDays(earliest.schedule.startDate, -1) },
        ...stamp,
      },
    ]
  }
  return { plan: { ...plan, recurring }, seriesId: loan.repaymentSeriesId ?? earliest.id }
}
