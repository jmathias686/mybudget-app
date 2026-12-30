import { accountMoney } from './accounts'
import { addDays, addMonthsClamped, dayNumber, parseISO } from './dates'
import { amountInMonth } from './recurrence'
import type { Cents, HouseholdDoc, ISODate, Loan, LoanFrequency, PlanDoc, Transaction, YearMonth } from './schema'

export const PERIODS_PER_YEAR: Record<LoanFrequency, number> = { weekly: 52, fortnightly: 26, monthly: 12 }
const MAX_YEARS = 50

/** Repayment dates in [from, until], anchored on `anchor` (any past or future repayment date). */
export function repaymentDates(anchor: ISODate, frequency: LoanFrequency, from: ISODate, until: ISODate): ISODate[] {
  const out: ISODate[] = []
  if (from > until) return out
  if (frequency === 'monthly') {
    const a = parseISO(anchor)
    const f = parseISO(from)
    for (let k = (f.y - a.y) * 12 + (f.m - a.m) - 1; ; k++) {
      const date = addMonthsClamped(anchor, k, a.d)
      if (date > until) break
      if (date >= from) out.push(date)
    }
    return out
  }
  const step = frequency === 'weekly' ? 7 : 14
  const diff = dayNumber(from) - dayNumber(anchor)
  for (let date = addDays(anchor, Math.ceil(diff / step) * step); date <= until; date = addDays(date, step)) out.push(date)
  return out
}

export interface SimInput {
  /** Principal owed at the end of `start`. */
  balance: Cents
  start: ISODate
  annualRatePct: number
  repayment: Cents
  frequency: LoanFrequency
  /** Any repayment date – anchors the schedule. */
  anchor: ISODate
  interestOnly?: boolean
  offset?: Cents
  /** Added to the offset on the 1st of every month. */
  offsetPerMonth?: Cents
  extraPerRepayment?: Cents
  /** Bank debits accrued interest on this day each month; otherwise on each repayment date. */
  interestChargeDay?: number
  until?: ISODate
}

export interface SimPeriod {
  n: number
  date: ISODate
  payment: Cents
  /** Interest debited since the previous repayment. */
  interest: Cents
  principal: Cents
  balance: Cents
  offset: Cents
}

export interface SimResult {
  periods: SimPeriod[]
  totalInterest: Cents
  /** Date of the final repayment, or null if not repaid within the horizon. */
  payoffDate: ISODate | null
}

/**
 * Day-by-day amortisation the way Australian lenders calculate it: interest accrues daily on
 * max(0, balance − offset) × rate ÷ 365, is debited monthly (or with each repayment), and repayments come out on their dates.
 */
export function simulateLoan(input: SimInput): SimResult {
  const dailyRate = input.annualRatePct / 100 / 365
  const end = input.until ?? addDays(input.start, Math.round(MAX_YEARS * 365.25))
  const isRepayment = new Set(repaymentDates(input.anchor, input.frequency, addDays(input.start, 1), end))
  const chargeDay = input.interestChargeDay === undefined ? undefined : Math.min(input.interestChargeDay, 28)
  const extra = input.extraPerRepayment ?? 0
  let balance = input.balance
  let offset = input.offset ?? 0
  let accrued = 0
  let debited = 0
  let totalInterest = 0
  let lastCheck = balance
  const periods: SimPeriod[] = []

  const debit = () => {
    const amount = Math.round(accrued)
    balance += amount
    totalInterest += amount
    debited += amount
    accrued -= amount
  }

  for (let day = input.start; balance > 0 && day < end; ) {
    day = addDays(day, 1)
    const d = Number(day.slice(8, 10))
    if (d === 1 && input.offsetPerMonth) offset += input.offsetPerMonth
    accrued += Math.max(0, balance - offset) * dailyRate
    if (chargeDay !== undefined && d === chargeDay) debit()
    if (!isRepayment.has(day)) continue
    if (chargeDay === undefined) debit()
    let payment = (input.interestOnly ? debited : input.repayment) + extra
    if (payment >= balance + Math.round(accrued)) {
      debit()
      payment = balance
    }
    balance -= payment
    periods.push({ n: periods.length + 1, date: day, payment, interest: debited, principal: payment - debited, balance, offset })
    debited = 0
    // Give up if the balance isn't falling (repayment below the interest).
    if (!input.interestOnly && periods.length % 52 === 0) {
      if (balance >= lastCheck) break
      lastCheck = balance
    }
  }
  return { periods, totalInterest, payoffDate: balance <= 0 ? (periods.at(-1)?.date ?? null) : null }
}

/** Standard annuity repayment to clear `balance` in `periods` with no offset. */
export function requiredRepayment(balance: Cents, annualRatePct: number, periods: number, periodsPerYear: number): Cents {
  if (periods <= 0) return balance
  const i = annualRatePct / 100 / periodsPerYear
  if (i === 0) return Math.ceil(balance / periods)
  return Math.ceil((balance * i) / (1 - Math.pow(1 + i, -periods)))
}

/** Smallest repayment that still clears the loan by `deadline` given the offset (bisection on the daily model). */
export function repaymentToFinishBy(input: Omit<SimInput, 'repayment'>, deadline: ISODate): Cents {
  const ppy = PERIODS_PER_YEAR[input.frequency]
  const periods = Math.max(1, periodsBetween(input.start, deadline, ppy))
  let lo = 0
  let hi = requiredRepayment(input.balance, input.annualRatePct, periods, ppy) + 500
  for (let k = 0; k < 30 && hi - lo > 1; k++) {
    const mid = Math.floor((lo + hi) / 2)
    const r = simulateLoan({ ...input, repayment: mid, interestOnly: false, until: addDays(deadline, 1) })
    if (r.payoffDate !== null && r.payoffDate <= deadline) hi = mid
    else lo = mid
  }
  return hi
}

export function periodsBetween(from: ISODate, to: ISODate, periodsPerYear: number): number {
  return Math.max(0, Math.round(((dayNumber(to) - dayNumber(from)) * periodsPerYear) / 365.25))
}

export function monthsBetween(from: ISODate, to: ISODate): number {
  return Math.round(((dayNumber(to) - dayNumber(from)) * 12) / 365.25)
}

// ---------- Offset ----------

/** Money currently in the loan's offset accounts (balance snapshot + every flow since). */
export function offsetBalance(loan: Loan, household: HouseholdDoc, transactions: Transaction[], today: ISODate): Cents {
  return household.accounts
    .filter((a) => loan.offsetAccountIds.includes(a.id))
    .reduce((s, a) => s + Math.max(0, accountMoney(a, household, transactions, today)), 0)
}

/** Planned average net monthly flow into the given accounts from savings & transfer series. */
export function plannedMonthlyInto(accountIds: string[], household: HouseholdDoc, plan: PlanDoc | undefined, months: YearMonth[]): Cents {
  if (!plan || months.length === 0) return 0
  const ids = new Set(accountIds)
  const goalIds = new Set(household.buckets.filter((b) => b.accountId && ids.has(b.accountId)).map((b) => b.id))
  const inflows = [
    ...plan.allocations.filter((a) => goalIds.has(a.bucketId) && !(a.accountId && ids.has(a.accountId))),
    ...(plan.transfers ?? []).filter((t) => ids.has(t.toAccountId) && !ids.has(t.fromAccountId)),
  ]
  const outflows = (plan.transfers ?? []).filter((t) => ids.has(t.fromAccountId) && !ids.has(t.toAccountId))
  const total = months.reduce(
    (m, month) => m + inflows.reduce((s, a) => s + amountInMonth(a, month), 0) - outflows.reduce((s, a) => s + amountInMonth(a, month), 0),
    0,
  )
  return Math.round(total / months.length)
}

// ---------- Loan status ----------

export interface WhatIf {
  extraPerRepayment?: Cents
  extraOffsetPerMonth?: Cents
  annualRatePct?: number
  /** Assume planned savings keep flowing into the offset. Default false: the offset stays as it is today (like a bank calculator). */
  includeOffsetGrowth?: boolean
}

export interface LoanStatus {
  periodsPerYear: number
  estimatedBalance: Cents
  offset: Cents
  netDebt: Cents
  lvr: number | null
  interestPerMonth: Cents
  interestSavedPerMonth: Cents
  principalPerMonth: Cents
  repaymentPerMonth: Cents
  nextRepayment: ISODate | null
  withOffset: SimResult
  withoutOffset: SimResult
  interestSaved: Cents
  monthsSaved: number | null
  payoffDate: ISODate | null
  payoffDateWithoutOffset: ISODate | null
  /** Repayment that would still finish by the term end thanks to the offset. */
  repaymentToKeepTerm: Cents | null
}

export const loanAnchor = (loan: Loan): ISODate => loan.repaymentStartDate ?? loan.balanceAsOf

export function loanStatus(loan: Loan, offset: Cents, offsetPerMonth: Cents, today: ISODate, whatIf: WhatIf = {}): LoanStatus {
  const ppy = PERIODS_PER_YEAR[loan.repaymentFrequency]
  const rate = whatIf.annualRatePct ?? loan.annualRatePct
  const interestOnly = loan.repaymentType === 'interest-only'
  const anchor = loanAnchor(loan)
  const common = { frequency: loan.repaymentFrequency, anchor, interestOnly, interestChargeDay: loan.interestChargeDay }

  // Roll the last known balance forward to today, assuming scheduled repayments were made.
  const estimatedBalance =
    loan.balanceAsOf < today
      ? (simulateLoan({
          ...common,
          balance: loan.balance,
          start: loan.balanceAsOf,
          annualRatePct: loan.annualRatePct,
          repayment: loan.repayment,
          offset,
          until: addDays(today, 1),
        }).periods.at(-1)?.balance ?? loan.balance)
      : loan.balance

  const growth = (whatIf.includeOffsetGrowth ? offsetPerMonth : 0) + (whatIf.extraOffsetPerMonth ?? 0)
  const base = { ...common, balance: estimatedBalance, start: today, annualRatePct: rate, repayment: loan.repayment }
  const withOffset = simulateLoan({ ...base, offset, offsetPerMonth: growth, extraPerRepayment: whatIf.extraPerRepayment })
  const withoutOffset = simulateLoan({ ...base, extraPerRepayment: whatIf.extraPerRepayment })

  const monthlyRate = rate / 100 / 12
  const interestPerMonth = Math.round(Math.max(0, estimatedBalance - offset) * monthlyRate)
  const repaymentPerMonth = interestOnly ? interestPerMonth : Math.round((loan.repayment * ppy) / 12)
  const [next] = repaymentDates(anchor, loan.repaymentFrequency, today, addDays(today, 40))

  return {
    periodsPerYear: ppy,
    estimatedBalance,
    offset,
    netDebt: Math.max(0, estimatedBalance - offset),
    lvr: loan.propertyValue ? estimatedBalance / loan.propertyValue : null,
    interestPerMonth,
    interestSavedPerMonth: Math.round(Math.min(offset, estimatedBalance) * monthlyRate),
    principalPerMonth: Math.max(0, repaymentPerMonth - interestPerMonth),
    repaymentPerMonth,
    nextRepayment: next ?? null,
    withOffset,
    withoutOffset,
    interestSaved: withoutOffset.totalInterest - withOffset.totalInterest,
    monthsSaved:
      withOffset.payoffDate && withoutOffset.payoffDate ? monthsBetween(withOffset.payoffDate, withoutOffset.payoffDate) : null,
    payoffDate: withOffset.payoffDate,
    payoffDateWithoutOffset: withoutOffset.payoffDate,
    repaymentToKeepTerm:
      loan.termEndDate && loan.termEndDate > today && !interestOnly
        ? repaymentToFinishBy({ ...base, offset, offsetPerMonth: growth }, loan.termEndDate)
        : null,
  }
}

/** Calendar-year totals for charts. */
export function yearlyBreakdown(sim: SimResult) {
  const years = new Map<number, { year: number; interest: Cents; principal: Cents; balance: Cents; offset: Cents }>()
  for (const p of sim.periods) {
    const year = Number(p.date.slice(0, 4))
    const y = years.get(year) ?? { year, interest: 0, principal: 0, balance: 0, offset: 0 }
    y.interest += p.interest
    y.principal += p.principal
    y.balance = p.balance
    y.offset = p.offset
    years.set(year, y)
  }
  return [...years.values()]
}
