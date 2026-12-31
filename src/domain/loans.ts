import { addDays, dayNumber } from './dates'
import { repaymentDates } from './mortgage'
import { effectiveOccurrences, occurrences } from './recurrence'
import { lineOf, rootId } from './scheduled'
import type { Cents, Frequency, HouseholdDoc, ISODate, Loan, LoanFrequency, OccurrenceException, PlanDoc, RecurringItem } from './schema'
import { JOINT_PAYER } from './schema'

export const MORTGAGE_CATEGORY_ID = 'cat-mortgage'
/** Categories older versions filed loan repayments under. */
const LEGACY_REPAYMENT_CATEGORIES = new Set([MORTGAGE_CATEGORY_ID, 'cat-rent'])

const PERIOD_DAYS: Record<LoanFrequency, number> = { weekly: 7, fortnightly: 14, monthly: 30 }
/** Two repayments closer than this are the same repayment counted twice (≈ 60% of the repayment period). */
const sameRepaymentWithin = (f: LoanFrequency) => Math.ceil(PERIOD_DAYS[f] * 0.6)

const loanCategory = (loan: Loan) => loan.categoryId ?? MORTGAGE_CATEGORY_ID
const norm = (s: string) => s.trim().toLowerCase()

function legacyChain(loan: Loan, plans: Record<number, PlanDoc>, plan: PlanDoc): RecurringItem[] {
  if (!loan.repaymentSeriesId) return []
  const linked = Object.values(plans)
    .flatMap((p) => p.recurring)
    .find((r) => r.id === loan.repaymentSeriesId)
  const root = linked ? rootId(linked) : loan.repaymentSeriesId
  return plan.recurring.filter((r) => !r.loanId && (r.id === loan.repaymentSeriesId || rootId(r) === root))
}

/** The plan's series linked to a loan: tagged with `loanId`, or (older data) the `repaymentSeriesId` / `copiedFrom` chain. */
export function loanSeries(loan: Loan, plans: Record<number, PlanDoc>, plan: PlanDoc): RecurringItem[] {
  const tagged = plan.recurring.filter((r) => r.loanId === loan.id)
  const legacy = legacyChain(loan, plans, plan).filter((r) => !tagged.some((t) => t.id === r.id))
  return [...tagged, ...legacy].sort((a, b) => a.schedule.startDate.localeCompare(b.schedule.startDate))
}

/**
 * Unlinked series that look like this loan's repayments – e.g. left behind when an older version replaced the series after a
 * schedule change: named "<loan> repayment", or a repayment category with the loan's amount and frequency.
 */
export function repaymentCandidates(loan: Loan, household: HouseholdDoc, plans: Record<number, PlanDoc>, plan: PlanDoc): RecurringItem[] {
  const taken = new Set(household.loans.filter((l) => !l.archived).flatMap((l) => loanSeries(l, plans, plan).map((r) => r.id)))
  return plan.recurring.filter(
    (r) =>
      !taken.has(r.id) &&
      (!r.loanId || !household.loans.some((l) => l.id === r.loanId)) &&
      (norm(r.name) === norm(`${loan.name} repayment`) ||
        ((r.categoryId === loanCategory(loan) || LEGACY_REPAYMENT_CATEGORIES.has(r.categoryId)) &&
          r.amount === loan.repayment &&
          r.schedule.frequency === loan.repaymentFrequency)),
  )
}

/** Expenses a user might pick as this loan's repayments: housing costs or anything named like a loan, not used by another loan. */
export function possibleRepaymentSeries(loan: Loan, household: HouseholdDoc, plans: Record<number, PlanDoc>, plan: PlanDoc): RecurringItem[] {
  const mine = new Set(loanSeries(loan, plans, plan).map((r) => r.id))
  const others = new Set(household.loans.filter((l) => l.id !== loan.id && !l.archived).flatMap((l) => loanSeries(l, plans, plan).map((r) => r.id)))
  const group = household.categories.find((c) => c.id === loanCategory(loan))?.group
  return plan.recurring.filter(
    (r) =>
      !mine.has(r.id) &&
      !others.has(r.id) &&
      (household.categories.find((c) => c.id === r.categoryId)?.group === group || /loan|mortgage|repay/i.test(r.name)),
  )
}

/** Anchor for the repayment cycle: the loan's repayment date, else the existing series start, else the balance date. */
export function repaymentAnchor(loan: Loan, series: RecurringItem[]): ISODate {
  return loan.repaymentStartDate ?? series[0]?.schedule.startDate ?? loan.balanceAsOf
}

export function desiredSeries(loan: Loan): Pick<RecurringItem, 'name' | 'categoryId' | 'amount' | 'ownership' | 'paidBy' | 'accountId'> {
  return {
    name: `${loan.name} repayment`,
    categoryId: loanCategory(loan),
    amount: loan.repayment,
    ownership:
      loan.ownership.type === 'joint'
        ? { type: 'joint', split: { method: 'household-default' } }
        : { type: 'personal', personId: loan.ownership.personId },
    paidBy: loan.paidBy ?? (loan.ownership.type === 'joint' ? JOINT_PAYER : loan.ownership.personId),
    accountId: loan.accountId,
  }
}

interface Occ {
  date: ISODate
  originalDate: ISODate
  /** Series amount (before any per-occurrence override). */
  base: Cents
  frequency: Frequency
  exception?: OccurrenceException
  skipped: boolean
}

export interface CountedRepayment {
  date: ISODate
  amount: Cents
}

export interface NormaliseInput {
  plan: PlanDoc
  plans: Record<number, PlanDoc>
  loan: Loan
  /** The plan's financial year. */
  range: { start: ISODate; end: ISODate }
  /** Count repayments from this date (≥ range.start). */
  from: ISODate
  today: ISODate
  /** Unlinked series to merge into the loan (see `repaymentCandidates`). */
  adopt?: RecurringItem[]
  /** Saved from the loan form: name/owner/payer/account and the repayment amount (from the next repayment) come from the loan. */
  applyLoanDetails?: boolean
  newId: () => string
  t: { actor: string; now: string }
}

export interface NormaliseResult {
  plan: PlanDoc
  /** First (root) series of the loan, or undefined when nothing is counted. */
  seriesId: string | undefined
  /** Repayments counted in the financial year before and after. */
  before: CountedRepayment[]
  after: CountedRepayment[]
  merged: RecurringItem[]
}

const counted = (items: RecurringItem[], range: { start: ISODate; end: ISODate }): CountedRepayment[] =>
  items
    .flatMap((r) => effectiveOccurrences(lineOf('recurring', r), range.start, range.end).map((o) => ({ date: o.date, amount: o.amount })))
    .sort((a, b) => a.date.localeCompare(b.date))

/**
 * Rebuilds a loan's repayment series in one financial-year plan so that:
 *  - nothing before `from` is counted;
 *  - past repayments stay as they were, except that a repayment counted twice (two within the same repayment period) is
 *    counted once – the series created first wins;
 *  - past gaps are filled on the loan's repayment cycle;
 *  - upcoming repayments fall on the loan's repayment dates (so a changed repayment date applies from the next repayment);
 *  - the result is a few non-overlapping series linked to the loan (`loanId`), with skips and per-repayment edits kept.
 * Running it again on its own output changes nothing.
 */
export function normaliseRepayments(input: NormaliseInput): NormaliseResult {
  const { plan, plans, loan, range, from, today, newId, t } = input
  const linked = loanSeries(loan, plans, plan)
  const merged = (input.adopt ?? []).filter((a) => !linked.some((l) => l.id === a.id))
  const parts = [...linked, ...merged]
  const before = counted(parts, range)
  // Series created first are trusted first (the original over anything added later to fill gaps).
  const priority = [...parts].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.schedule.startDate.localeCompare(b.schedule.startDate))
  const byCreation = (a: RecurringItem, b: RecurringItem) => a.createdAt.localeCompare(b.createdAt)
  // Keep the id of the loan's own (earliest-created) series so `repaymentSeriesId` and links stay valid.
  const root = [...linked].sort(byCreation)[0] ?? priority[0]
  const freq = loan.repaymentFrequency
  const within = sameRepaymentWithin(freq)
  const anchor = repaymentAnchor(loan, linked.length ? linked : priority)
  const lastDay = range.end

  const close = (a: ISODate, b: ISODate) => Math.abs(dayNumber(a) - dayNumber(b)) < within
  const OPEN = '9999-12-31'
  type Kept = Occ & { partId: string | null; span: { start: ISODate; end: ISODate } | null }
  const kept: Kept[] = []
  const occOf = (r: RecurringItem, lo: ISODate, hi: ISODate): Occ[] =>
    lo > hi
      ? []
      : effectiveOccurrences(lineOf('recurring', r), lo, hi, { includeSkipped: true }).map((o) => ({
          date: o.date,
          originalDate: o.originalDate,
          base: r.amount,
          frequency: r.schedule.frequency,
          exception: o.exception,
          skipped: o.skipped,
        }))
  const activeAt = (d: ISODate) =>
    [...parts]
      .filter((r) => r.schedule.startDate <= d && (!r.schedule.endDate || d <= r.schedule.endDate))
      .sort((a, b) => b.schedule.startDate.localeCompare(a.schedule.startDate))[0]
  const firstStart = priority.map((r) => r.schedule.startDate).sort()[0]
  // A repayment is due on a cycle date before the series started (e.g. counting from 1 July), while one runs, or between two
  // parts – never after the series was ended on purpose.
  const due = (d: ISODate) =>
    parts.length === 0 || d < firstStart || !!activeAt(d) || parts.some((r) => r.schedule.startDate > d)

  // Past: keep what was counted. Two series running over the same dates are the same repayments counted twice: within a
  // repayment period only the series created first counts. (Consecutive parts – e.g. before/after a date change – never clash.)
  const pastEnd = today < lastDay ? today : lastDay
  for (const r of priority) {
    const span = { start: r.schedule.startDate, end: r.schedule.endDate ?? OPEN }
    for (const o of occOf(r, from, pastEnd)) {
      const clash = kept.some((k) => k.partId !== r.id && k.span && k.span.start <= span.end && span.start <= k.span.end && close(k.date, o.date))
      if (!clash) kept.push({ ...o, partId: r.id, span })
    }
  }
  const amountNear = (date: ISODate) =>
    [...kept].sort((a, b) => Math.abs(dayNumber(a.date) - dayNumber(date)) - Math.abs(dayNumber(b.date) - dayNumber(date)))[0]?.base ??
    loan.repayment
  // Fill past gaps on the loan's cycle (never next to an existing repayment).
  for (const d of repaymentDates(anchor, freq, from, pastEnd))
    if (due(d) && !activeAt(d) && !kept.some((k) => close(k.date, d)))
      kept.push({ date: d, originalDate: d, base: amountNear(d), frequency: freq, skipped: false, partId: null, span: null })

  // Upcoming: on the loan's repayment dates, replacing the series' own upcoming dates (so a changed date applies from the next
  // repayment); per-repayment edits move to the nearest new date.
  const futureFrom = addDays(today, 1) > from ? addDays(today, 1) : from
  const upcomingOld = priority.flatMap((r) => occOf(r, futureFrom, lastDay))
  for (const d of repaymentDates(anchor, freq, futureFrom, lastDay)) {
    if (!due(d)) continue
    const part = activeAt(d)
    const old = upcomingOld.find((o) => o.exception && close(o.originalDate, d))
    const exception = old?.exception ? { ...old.exception, date: old.exception.date === old.originalDate ? undefined : old.exception.date } : undefined
    kept.push({
      date: exception?.date ?? d,
      originalDate: d,
      base: input.applyLoanDetails || !part ? loan.repayment : part.amount,
      frequency: freq,
      exception,
      skipped: exception?.skip === true,
      partId: null,
      span: null,
    })
  }

  // Compress into as few series as possible (a new one whenever the amount, frequency or cycle changes).
  kept.sort((a, b) => a.originalDate.localeCompare(b.originalDate))
  const segments: Array<{ start: ISODate; last: ISODate; base: Cents; frequency: Frequency; items: Occ[] }> = []
  for (const o of kept) {
    const seg = segments.at(-1)
    const next = seg && occurrences({ frequency: seg.frequency, startDate: seg.start }, addDays(seg.last, 1), addDays(seg.last, 400))[0]
    if (seg && seg.base === o.base && seg.frequency === o.frequency && next === o.originalDate) {
      seg.last = o.originalDate
      seg.items.push(o)
    } else segments.push({ start: o.originalDate, last: o.originalDate, base: o.base, frequency: o.frequency, items: [o] })
  }

  const ongoing = parts.length === 0 || parts.some((r) => r.schedule.startDate <= lastDay && (!r.schedule.endDate || r.schedule.endDate >= lastDay))
  const details = input.applyLoanDetails || !root ? desiredSeries(loan) : { ...root, categoryId: loanCategory(loan) }
  const rootIdValue = root?.id ?? newId()
  const series: RecurringItem[] = segments.map((seg, i) => {
    const exceptions = Object.fromEntries(
      seg.items
        .filter((o) => o.exception)
        .map((o) => {
          const ex = { ...o.exception }
          if (ex.date === o.originalDate) delete ex.date
          return [o.originalDate, ex]
        }),
    )
    const isLast = i === segments.length - 1
    return {
      ...(root ?? {}),
      name: details.name,
      categoryId: details.categoryId,
      ownership: details.ownership,
      paidBy: details.paidBy,
      accountId: details.accountId,
      id: i === 0 ? rootIdValue : newId(),
      loanId: loan.id,
      copiedFrom: i === 0 ? root?.copiedFrom : rootId(root ?? ({ id: rootIdValue } as RecurringItem)),
      amount: seg.base,
      schedule: { frequency: seg.frequency, startDate: seg.start, ...(isLast && ongoing ? {} : { endDate: seg.last }) },
      exceptions: Object.keys(exceptions).length ? exceptions : undefined,
      overrides: undefined,
      createdAt: i === 0 && root ? root.createdAt : t.now,
      createdBy: i === 0 && root ? root.createdBy : t.actor,
      updatedAt: t.now,
      updatedBy: t.actor,
    } as RecurringItem
  })

  const removed = new Set(parts.map((r) => r.id))
  const next: PlanDoc = { ...plan, recurring: [...plan.recurring.filter((r) => !removed.has(r.id)), ...series] }
  return { plan: next, seriesId: series[0]?.id, before, after: counted(series, range), merged }
}

export interface RepaymentChange {
  added: CountedRepayment[]
  removed: CountedRepayment[]
  /** Net change in counted spending. */
  delta: Cents
}

/** What a fix would change in the counted repayments (date/amount pairs that appear or disappear). */
export function repaymentChange(before: CountedRepayment[], after: CountedRepayment[]): RepaymentChange {
  const key = (r: CountedRepayment) => `${r.date}|${r.amount}`
  const minus = (a: CountedRepayment[], b: CountedRepayment[]) => {
    const pool = new Map<string, number>()
    for (const r of b) pool.set(key(r), (pool.get(key(r)) ?? 0) + 1)
    return a.filter((r) => {
      const n = pool.get(key(r)) ?? 0
      if (n === 0) return true
      pool.set(key(r), n - 1)
      return false
    })
  }
  const added = minus(after, before)
  const removed = minus(before, after)
  const sum = (l: CountedRepayment[]) => l.reduce((s, r) => s + r.amount, 0)
  return { added, removed, delta: sum(added) - sum(removed) }
}

export interface RepaymentIssue {
  loan: Loan
  from: ISODate
  change: RepaymentChange
  /** Unlinked series that will be merged into the loan's repayments. */
  merged: RecurringItem[]
  wrongCategory: boolean
}

/** Loans whose counted repayments in this plan would change if normalised (double-ups, gaps, off-cycle dates, category). */
export function repaymentIssues(
  household: HouseholdDoc,
  plans: Record<number, PlanDoc>,
  plan: PlanDoc,
  range: { start: ISODate; end: ISODate },
  today: ISODate,
  fromOverride?: Record<string, ISODate>,
): RepaymentIssue[] {
  const out: RepaymentIssue[] = []
  for (const loan of household.loans) {
    if (loan.archived || loan.countRepayments === false) continue
    const chosen = fromOverride?.[loan.id] ?? loan.countRepaymentsFrom
    const from = chosen && chosen > range.start ? chosen : range.start
    if (from > range.end || from > today) continue
    const adopt = repaymentCandidates(loan, household, plans, plan)
    const parts = [...loanSeries(loan, plans, plan), ...adopt]
    const result = normaliseRepayments({ plan, plans, loan, range, from, today, adopt, newId: () => 'preview', t: { actor: '', now: '' } })
    const change = repaymentChange(result.before, result.after)
    const wrongCategory = parts.some((r) => r.categoryId !== loanCategory(loan))
    if (change.added.length || change.removed.length || wrongCategory) out.push({ loan, from, change, merged: result.merged, wrongCategory })
  }
  return out
}

export interface ChangeSummary {
  /** Repayments counted twice (removed while another repayment stays within the same period). */
  duplicates: CountedRepayment[]
  /** Repayments that weren't counted and will be. */
  missing: CountedRepayment[]
  /** Upcoming repayments moving to the loan's repayment date. */
  moved: Array<{ from: ISODate; to: ISODate }>
  /** Repayments before the count-from date that will no longer count. */
  beforeFrom: CountedRepayment[]
}

/** Groups a fix's changes for display. */
export function summariseChange(issue: Pick<RepaymentIssue, 'change' | 'from' | 'loan'>): ChangeSummary {
  const within = sameRepaymentWithin(issue.loan.repaymentFrequency)
  const added = [...issue.change.added]
  const moved: ChangeSummary['moved'] = []
  const leftover: CountedRepayment[] = []
  for (const r of issue.change.removed) {
    const i = added.findIndex((a) => a.amount === r.amount && Math.abs(dayNumber(a.date) - dayNumber(r.date)) < within)
    if (i >= 0 && r.date >= issue.from) moved.push({ from: r.date, to: added.splice(i, 1)[0].date })
    else leftover.push(r)
  }
  return {
    duplicates: leftover.filter((r) => r.date >= issue.from),
    beforeFrom: leftover.filter((r) => r.date < issue.from),
    missing: added,
    moved,
  }
}
