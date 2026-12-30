import { describe, expect, it } from 'vitest'
import { createHousehold, createPlan } from './defaults'
import { loanSeries, repairRepayments, repaymentGaps } from './loans'
import { stamp } from './records'
import { scheduledEntries } from './scheduled'
import type { Loan, PlanDoc, RecurringItem } from './schema'

const t = { actor: 'a', now: '2026-12-31T00:00:00Z' }
let n = 0
const id = () => `new-${++n}`
const household = createHousehold('T', [{ id: 'a', name: 'A' }])
const loan: Loan = {
  id: 'loan',
  name: 'Home loan',
  ownership: { type: 'joint' },
  balance: 500_000_00,
  balanceAsOf: '2026-12-30',
  annualRatePct: 6,
  repaymentType: 'principal-and-interest',
  repayment: 1_500_00,
  repaymentFrequency: 'fortnightly',
  offsetAccountIds: [],
  repaymentSeriesId: 'rep',
  countRepayments: true,
  archived: false,
}
household.loans = [loan]
// How loans were set up before: series starting the day the loan was added, filed under Rent.
const oldSeries = stamp<RecurringItem>(
  {
    id: 'rep',
    name: 'Home loan repayment',
    categoryId: 'cat-rent',
    amount: 1_500_00,
    schedule: { frequency: 'fortnightly', startDate: '2026-12-30' },
    ownership: { type: 'joint', split: { method: 'household-default' } },
  },
  'a',
)
const plan: PlanDoc = { ...createPlan(2027), recurring: [oldSeries] }

describe('loan repayment gaps', () => {
  it('detects repayments only counted from when the loan was added, and in the wrong category', () => {
    const [gap] = repaymentGaps(household, { 2027: plan }, plan, '2026-12-31')
    expect(gap).toMatchObject({ expectedFrom: '2026-07-01', countedFrom: '2026-12-30', wrongCategory: true })
  })

  it('fills the gap from the FY start as part of the same chain, and fixes the category', () => {
    const { plan: fixed, seriesId } = repairRepayments(plan, { 2027: plan }, loan, '2026-07-01', id, t)
    expect(seriesId).toBe('rep')
    expect(loanSeries(loan, { 2027: fixed }, fixed).map((s) => [s.schedule.startDate, s.schedule.endDate, s.categoryId])).toEqual([
      ['2026-07-01', '2026-12-29', 'cat-mortgage'],
      ['2026-12-30', undefined, 'cat-mortgage'],
    ])
    const july = scheduledEntries(fixed, household, '2026-07-01', '2026-07-31').filter((e) => e.tx.categoryId === 'cat-mortgage')
    expect(july.map((e) => e.date)).toEqual(['2026-07-01', '2026-07-15', '2026-07-29'])
    expect(repaymentGaps(household, { 2027: fixed }, fixed, '2026-12-31')).toEqual([])
  })

  it('creates the series when a loan has none, respecting a later count-from date', () => {
    const noSeries = { ...loan, repaymentSeriesId: undefined, repaymentStartDate: '2026-12-30', countRepaymentsFrom: '2026-10-01' }
    const empty = createPlan(2027)
    const h = { ...household, loans: [noSeries] }
    expect(repaymentGaps(h, { 2027: empty }, empty, '2026-12-31')[0]).toMatchObject({ expectedFrom: '2026-10-07', countedFrom: null })
    const { plan: fixed, seriesId } = repairRepayments(empty, { 2027: empty }, noSeries, '2026-10-01', id, t)
    expect(fixed.recurring).toHaveLength(1)
    expect(fixed.recurring[0]).toMatchObject({ id: seriesId, schedule: { startDate: '2026-10-07' }, categoryId: 'cat-mortgage', amount: 1_500_00 })
  })
})
