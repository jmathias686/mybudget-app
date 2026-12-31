import { describe, expect, it } from 'vitest'
import { buildDemoData } from './demo'
import { createHousehold, createPlan } from './defaults'
import { normaliseRepayments, repaymentCandidates, repaymentChange, repaymentIssues, summariseChange } from './loans'
import { stamp } from './records'
import { scheduledEntries } from './scheduled'
import type { Loan, PlanDoc, RecurringItem } from './schema'

const range = { start: '2026-07-01', end: '2027-06-30' }
let n = 0
const newId = () => `new-${++n}`
const t = { actor: 'a', now: '2027-01-01T00:00:00Z' }

const household = createHousehold('T', [{ id: 'a', name: 'A' }])
const baseLoan: Loan = {
  id: 'loan',
  name: 'Home loan',
  ownership: { type: 'joint' },
  balance: 500_000_00,
  balanceAsOf: '2026-07-01',
  annualRatePct: 6,
  repaymentType: 'principal-and-interest',
  repayment: 1_500_00,
  repaymentFrequency: 'fortnightly',
  offsetAccountIds: [],
  countRepayments: true,
  archived: false,
}
const series = (id: string, createdAt: string, schedule: RecurringItem['schedule'], extra: Partial<RecurringItem> = {}): RecurringItem =>
  stamp<RecurringItem>(
    {
      id,
      name: 'Home loan repayment',
      categoryId: 'cat-mortgage',
      amount: 1_500_00,
      schedule,
      ownership: { type: 'joint', split: { method: 'household-default' } },
      createdAt,
      createdBy: 'a',
      ...extra,
    },
    'a',
    createdAt,
  )
const planWith = (recurring: RecurringItem[]): PlanDoc => ({ ...createPlan(2027), recurring })
const countedIn = (plan: PlanDoc, from: string, to: string) =>
  scheduledEntries(plan, household, from, to).filter((e) => e.kind === 'recurring').map((e) => e.date)

describe('loan repayments', () => {
  // The reported double-up: an older version replaced the series after a schedule change (leaving the original unlinked),
  // then "Fix repayments" filled July onwards on the new cycle on top of the original.
  const original = series('orig', '2026-08-01T00:00:00Z', { frequency: 'fortnightly', startDate: '2026-07-03', endDate: '2026-12-30' }, { categoryId: 'cat-rent' })
  const replacement = series('new', '2026-12-28T00:00:00Z', { frequency: 'fortnightly', startDate: '2026-12-31' })
  const filler = series('fill', '2026-12-30T00:00:00Z', { frequency: 'fortnightly', startDate: '2026-07-02', endDate: '2026-12-30' }, { copiedFrom: 'new' })
  const loan: Loan = { ...baseLoan, repaymentSeriesId: 'new', repaymentStartDate: '2026-12-31' }
  const hh = { ...household, loans: [loan] }
  const doubled = planWith([original, replacement, filler])

  it('detects the double-up and fixes it by keeping the original series', () => {
    expect(countedIn(doubled, '2026-07-01', '2026-07-31')).toHaveLength(6)
    expect(repaymentCandidates(loan, hh, { 2027: doubled }, doubled).map((r) => r.id)).toEqual(['orig'])

    const [issue] = repaymentIssues(hh, { 2027: doubled }, doubled, range, '2027-01-01')
    expect(issue.merged.map((r) => r.id)).toEqual(['orig'])
    expect(issue.change.added).toEqual([])
    expect(issue.change.removed).toHaveLength(13)
    expect(issue.change.delta).toBe(-13 * 1_500_00)

    const fixed = normaliseRepayments({ plan: doubled, plans: { 2027: doubled }, loan, range, from: range.start, today: '2027-01-01', adopt: issue.merged, newId, t })
    expect(countedIn(fixed.plan, '2026-07-01', '2026-07-31')).toEqual(['2026-07-03', '2026-07-17', '2026-07-31'])
    expect(countedIn(fixed.plan, '2026-12-01', '2027-01-31')).toEqual(['2026-12-04', '2026-12-18', '2026-12-31', '2027-01-14', '2027-01-28'])
    expect(fixed.plan.recurring.every((r) => r.loanId === 'loan' && r.categoryId === 'cat-mortgage')).toBe(true)
    expect(fixed.seriesId).toBe('new')

    const again = { ...hh }
    expect(repaymentIssues(again, { 2027: fixed.plan }, fixed.plan, range, '2027-01-01')).toEqual([])
  })

  it('moves upcoming repayments to a changed repayment date and keeps the past', () => {
    const plan = planWith([series('s', '2026-07-01T00:00:00Z', { frequency: 'fortnightly', startDate: '2026-07-02' })])
    const moved: Loan = { ...baseLoan, repaymentSeriesId: 's', repaymentStartDate: '2027-01-06' }
    const r = normaliseRepayments({ plan, plans: { 2027: plan }, loan: moved, range, from: range.start, today: '2026-12-28', applyLoanDetails: true, newId, t })
    expect(countedIn(r.plan, '2026-12-01', '2027-01-31')).toEqual(['2026-12-03', '2026-12-17', '2027-01-06', '2027-01-20'])
    expect(countedIn(r.plan, '2026-07-01', '2026-07-31')).toEqual(['2026-07-02', '2026-07-16', '2026-07-30'])

    // The first new date can be within a week of the last old one: both are real repayments, nothing is "counted twice".
    const shifted = { ...moved, repaymentStartDate: '2027-01-06' }
    const daily = planWith([series('s', '2026-07-01T00:00:00Z', { frequency: 'fortnightly', startDate: '2026-07-01' })])
    const j = normaliseRepayments({ plan: daily, plans: { 2027: daily }, loan: shifted, range, from: range.start, today: '2027-01-01', applyLoanDetails: true, newId, t })
    expect(countedIn(j.plan, '2026-12-20', '2027-01-31')).toEqual(['2026-12-30', '2027-01-06', '2027-01-20'])
    const summary = summariseChange({ loan: shifted, from: range.start, change: repaymentChange(j.before, j.after) })
    expect(summary.duplicates).toEqual([])
    expect(summary.moved).toHaveLength(13)
  })

  it('counts from the chosen date: fills earlier repayments or drops ones before it', () => {
    const late = planWith([series('s', '2026-12-30T00:00:00Z', { frequency: 'fortnightly', startDate: '2026-12-30' })])
    const loan2: Loan = { ...baseLoan, repaymentSeriesId: 's' }
    const filled = normaliseRepayments({ plan: late, plans: { 2027: late }, loan: loan2, range, from: range.start, today: '2027-01-01', newId, t })
    expect(countedIn(filled.plan, '2026-07-01', '2026-07-31')).toEqual(['2026-07-01', '2026-07-15', '2026-07-29'])
    expect(repaymentChange(filled.before, filled.after).added).toHaveLength(13)

    const early = planWith([series('s', '2026-07-01T00:00:00Z', { frequency: 'fortnightly', startDate: '2026-07-01' })])
    const trimmed = normaliseRepayments({ plan: early, plans: { 2027: early }, loan: loan2, range, from: '2026-09-15', today: '2027-01-01', newId, t })
    expect(countedIn(trimmed.plan, '2026-07-01', '2026-09-14')).toEqual([])
    expect(countedIn(trimmed.plan, '2026-09-15', '2026-09-30')).toEqual(['2026-09-23'])
  })

  it('does not restart repayments after the series was ended', () => {
    const ended = planWith([series('s', '2026-07-01T00:00:00Z', { frequency: 'fortnightly', startDate: '2026-07-01', endDate: '2026-10-31' })])
    const loan3: Loan = { ...baseLoan, repaymentSeriesId: 's' }
    expect(repaymentIssues({ ...household, loans: [loan3] }, { 2027: ended }, ended, range, '2027-01-01')).toEqual([])
  })

  it('finds nothing to fix in the demo data', () => {
    const demo = buildDemoData('2026-12-30')
    expect(repaymentIssues(demo.household, { [demo.plan.fy]: demo.plan }, demo.plan, range, '2026-12-30')).toEqual([])
  })
})
