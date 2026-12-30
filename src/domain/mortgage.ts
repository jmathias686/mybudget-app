import { addDays, dayNumber } from './dates'
import { amountInMonth } from './recurrence'
import type { Account, Cents, HouseholdDoc, ISODate, Loan, LoanFrequency, PlanDoc, Transaction, YearMonth } from './schema'

export const PERIODS_PER_YEAR: Record<LoanFrequency, number> = { weekly: 52, fortnightly: 26, monthly: 12 }
const MAX_YEARS = 50

export interface SimInput {
  balance: Cents
  annualRatePct: number
  /** Scheduled repayment per period (ignored for interest-only, which pays the interest). */
  repayment: Cents
  periodsPerYear: number
  interestOnly?: boolean
  /** Offset balance at the start. */
  offset?: Cents
  /** Added to the offset every period (e.g. savings into goals held in the offset). */
  offsetPerPeriod?: Cents
  /** Extra repayment every period. */
  extraPerPeriod?: Cents
  maxPeriods?: number
}

export interface SimPeriod {
  n: number
  payment: Cents
  interest: Cents
  principal: Cents
  balance: Cents
  offset: Cents
}

export interface SimResult {
  periods: SimPeriod[]
  totalInterest: Cents
  /** Periods until the loan is repaid, or null if it never is (e.g. interest-only or repayment below interest). */
  payoffPeriods: number | null
}

/**
 * Amortisation with an offset account: each period interest accrues on (balance − offset), floored at 0,
 * matching how Australian offset accounts work (approximated per repayment period).
 */
export function simulateLoan(input: SimInput): SimResult {
  const rate = input.annualRatePct / 100 / input.periodsPerYear
  const max = input.maxPeriods ?? MAX_YEARS * input.periodsPerYear
  const extra = input.extraPerPeriod ?? 0
  let balance = input.balance
  let offset = input.offset ?? 0
  let totalInterest = 0
  const periods: SimPeriod[] = []
  for (let n = 1; n <= max && balance > 0; n++) {
    const interest = Math.round(Math.max(0, balance - offset) * rate)
    const scheduled = input.interestOnly ? interest : input.repayment
    const payment = Math.min(scheduled + extra, balance + interest)
    const principal = payment - interest
    balance -= principal
    totalInterest += interest
    offset += input.offsetPerPeriod ?? 0
    periods.push({ n, payment, interest, principal, balance, offset })
    if (principal <= 0 && extra === 0 && !input.interestOnly) break // never repays
  }
  return { periods, totalInterest, payoffPeriods: balance <= 0 ? periods.length : null }
}

/** Standard repayment to clear `balance` in `periods` (no offset). */
export function requiredRepayment(balance: Cents, annualRatePct: number, periods: number, periodsPerYear: number): Cents {
  if (periods <= 0) return balance
  const i = annualRatePct / 100 / periodsPerYear
  if (i === 0) return Math.ceil(balance / periods)
  return Math.ceil((balance * i) / (1 - Math.pow(1 + i, -periods)))
}

/** Smallest repayment that still clears the loan within `periods`, given the offset path (bisection). */
export function repaymentToFinishWithin(input: Omit<SimInput, 'repayment'>, periods: number): Cents {
  let lo = 0
  let hi = requiredRepayment(input.balance, input.annualRatePct, periods, input.periodsPerYear)
  for (let k = 0; k < 40 && hi - lo > 1; k++) {
    const mid = Math.floor((lo + hi) / 2)
    const r = simulateLoan({ ...input, repayment: mid, interestOnly: false, maxPeriods: periods })
    if (r.payoffPeriods !== null && r.payoffPeriods <= periods) hi = mid
    else lo = mid
  }
  return hi
}

export function periodsBetween(from: ISODate, to: ISODate, periodsPerYear: number): number {
  return Math.max(0, Math.round(((dayNumber(to) - dayNumber(from)) * periodsPerYear) / 365.25))
}

export function dateAfterPeriods(from: ISODate, periods: number, periodsPerYear: number): ISODate {
  return addDays(from, Math.round((periods * 365.25) / periodsPerYear))
}

// ---------- Offset / account balances ----------

/**
 * Estimated balance of an account: the last balance snapshot plus savings into goals held in the account since then.
 * Without a snapshot, the goals' opening balances are used as the starting point.
 */
export function accountBalance(account: Account, household: HouseholdDoc, actuals: Transaction[], today: ISODate): Cents {
  const goals = household.buckets.filter((b) => b.accountId === account.id)
  const goalIds = new Set(goals.map((g) => g.id))
  const since = account.balanceAsOf ?? '0000-01-01'
  const base = account.balance ?? goals.reduce((s, g) => s + g.openingBalance, 0)
  const added = actuals
    .filter((t) => t.type === 'savings' && t.bucketId && goalIds.has(t.bucketId) && t.date > since && t.date <= today)
    .reduce((s, t) => s + t.amount, 0)
  return base + added
}

/** Planned average monthly savings into goals held in the given accounts (from the FY plan). */
export function plannedMonthlyInto(
  accountIds: string[],
  household: HouseholdDoc,
  plan: PlanDoc | undefined,
  months: YearMonth[],
): Cents {
  if (!plan || months.length === 0) return 0
  const ids = new Set(accountIds)
  const goalIds = new Set(household.buckets.filter((b) => b.accountId && ids.has(b.accountId)).map((b) => b.id))
  const total = plan.allocations
    .filter((a) => goalIds.has(a.bucketId))
    .reduce((s, a) => s + months.reduce((m, month) => m + amountInMonth(a, month), 0), 0)
  return Math.round(total / months.length)
}

// ---------- Loan status ----------

export interface WhatIf {
  extraPerPeriod?: Cents
  extraOffsetPerMonth?: Cents
  annualRatePct?: number
}

export interface LoanStatus {
  periodsPerYear: number
  estimatedBalance: Cents
  offset: Cents
  netDebt: Cents
  lvr: number | null
  /** Per-month view of the current position. */
  interestPerMonth: Cents
  interestSavedPerMonth: Cents
  principalPerMonth: Cents
  repaymentPerMonth: Cents
  withOffset: SimResult
  withoutOffset: SimResult
  interestSaved: Cents
  periodsSaved: number | null
  payoffDate: ISODate | null
  payoffDateWithoutOffset: ISODate | null
  /** Repayment per period that would still finish by the term end, thanks to the offset (null without a term). */
  repaymentToKeepTerm: Cents | null
}

/**
 * Where the loan stands today and where it is heading.
 * `offset` = current offset balance; `offsetPerMonth` = expected monthly growth of the offset.
 */
export function loanStatus(loan: Loan, offset: Cents, offsetPerMonth: Cents, today: ISODate, whatIf: WhatIf = {}): LoanStatus {
  const ppy = PERIODS_PER_YEAR[loan.repaymentFrequency]
  const rate = whatIf.annualRatePct ?? loan.annualRatePct
  const interestOnly = loan.repaymentType === 'interest-only'

  // Roll the last known balance forward to today (assumes scheduled repayments were made).
  const elapsed = periodsBetween(loan.balanceAsOf, today, ppy)
  const rolled =
    elapsed > 0
      ? simulateLoan({ balance: loan.balance, annualRatePct: loan.annualRatePct, repayment: loan.repayment, periodsPerYear: ppy, interestOnly, offset, maxPeriods: elapsed })
      : null
  const estimatedBalance = rolled ? (rolled.periods.at(-1)?.balance ?? 0) : loan.balance

  const offsetPerPeriod = Math.round(((offsetPerMonth + (whatIf.extraOffsetPerMonth ?? 0)) * 12) / ppy)
  const base = { balance: estimatedBalance, annualRatePct: rate, repayment: loan.repayment, periodsPerYear: ppy, interestOnly }
  const withOffset = simulateLoan({ ...base, offset, offsetPerPeriod, extraPerPeriod: whatIf.extraPerPeriod })
  const withoutOffset = simulateLoan({ ...base, extraPerPeriod: whatIf.extraPerPeriod })

  const monthlyRate = rate / 100 / 12
  const interestPerMonth = Math.round(Math.max(0, estimatedBalance - offset) * monthlyRate)
  const interestSavedPerMonth = Math.round(Math.min(offset, estimatedBalance) * monthlyRate)
  const repaymentPerMonth = interestOnly ? interestPerMonth : Math.round((loan.repayment * ppy) / 12)

  const remainingTerm = loan.termEndDate ? periodsBetween(today, loan.termEndDate, ppy) : null
  return {
    periodsPerYear: ppy,
    estimatedBalance,
    offset,
    netDebt: Math.max(0, estimatedBalance - offset),
    lvr: loan.propertyValue ? estimatedBalance / loan.propertyValue : null,
    interestPerMonth,
    interestSavedPerMonth,
    principalPerMonth: Math.max(0, repaymentPerMonth - interestPerMonth),
    repaymentPerMonth,
    withOffset,
    withoutOffset,
    interestSaved: withoutOffset.totalInterest - withOffset.totalInterest,
    periodsSaved:
      withOffset.payoffPeriods !== null && withoutOffset.payoffPeriods !== null
        ? withoutOffset.payoffPeriods - withOffset.payoffPeriods
        : null,
    payoffDate: withOffset.payoffPeriods !== null ? dateAfterPeriods(today, withOffset.payoffPeriods, ppy) : null,
    payoffDateWithoutOffset:
      withoutOffset.payoffPeriods !== null ? dateAfterPeriods(today, withoutOffset.payoffPeriods, ppy) : null,
    repaymentToKeepTerm:
      remainingTerm && remainingTerm > 0 && !interestOnly
        ? repaymentToFinishWithin({ ...base, offset, offsetPerPeriod }, remainingTerm)
        : null,
  }
}

/** Yearly totals for charts. */
export function yearlyBreakdown(sim: SimResult, periodsPerYear: number) {
  const years: Array<{ year: number; interest: Cents; principal: Cents; balance: Cents; offset: Cents }> = []
  sim.periods.forEach((p) => {
    const y = Math.floor((p.n - 1) / periodsPerYear)
    years[y] ??= { year: y + 1, interest: 0, principal: 0, balance: 0, offset: 0 }
    years[y].interest += p.interest
    years[y].principal += p.principal
    years[y].balance = p.balance
    years[y].offset = p.offset
  })
  return years
}
