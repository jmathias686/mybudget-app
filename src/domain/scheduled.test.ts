import { describe, expect, it } from 'vitest'
import { jointBalances } from './balances'
import { createHousehold, createPlan } from './defaults'
import { amountInMonth, effectiveOccurrences } from './recurrence'
import { stamp } from './records'
import { actualMonth, projectMonth } from './projections'
import {
  carryOver,
  copyPlan,
  ongoingSeries,
  endSeriesBefore,
  scheduledEntries,
  setOccurrenceException,
  splitSeriesAt,
} from './scheduled'
import { JOINT_PAYER, type Allocation, type IncomeSource, type PlanDoc, type RecurringItem, type TransferSeries } from './schema'
import type { SplitContext } from './splits'

const t = { actor: 'a', now: '2026-08-01T00:00:00Z' }
const household = createHousehold('Test', [
  { id: 'a', name: 'A' },
  { id: 'b', name: 'B' },
])
const ctx: SplitContext = { personIds: ['a', 'b'], defaultSplit: { method: 'equal' }, incomeWeights: {} }

const rent = stamp<RecurringItem>(
  {
    id: 'rent',
    name: 'Rent',
    categoryId: 'cat-rent',
    amount: 1000_00,
    schedule: { frequency: 'fortnightly', startDate: '2026-07-01' },
    ownership: { type: 'joint', split: { method: 'equal' } },
    paidBy: 'a',
  },
  'a',
)
const pay = stamp<IncomeSource>(
  { id: 'pay', personId: 'b', name: 'Salary', netAmount: 3000_00, schedule: { frequency: 'monthly', startDate: '2026-07-15' } },
  'a',
)
const spendable = stamp<Allocation>(
  {
    id: 'spend',
    bucketId: 'b-spend-a',
    amount: 500_00,
    schedule: { frequency: 'monthly', startDate: '2026-07-20' },
    ownership: { type: 'personal', personId: 'a' },
  },
  'a',
)
const plan: PlanDoc = { ...createPlan(2027), incomes: [pay], recurring: [rent], allocations: [spendable] }

describe('occurrence exceptions', () => {
  it('skips, re-prices and moves single occurrences', () => {
    const line = {
      amount: 100,
      schedule: { frequency: 'weekly' as const, startDate: '2026-07-01' },
      exceptions: {
        '2026-07-08': { skip: true },
        '2026-07-15': { amount: 250 },
        '2026-07-29': { date: '2026-08-02' }, // moved into August
      },
    }
    expect(effectiveOccurrences(line, '2026-07-01', '2026-07-31').map((o) => [o.date, o.amount])).toEqual([
      ['2026-07-01', 100],
      ['2026-07-15', 250],
      ['2026-07-22', 100],
    ])
    expect(amountInMonth(line, '2026-07')).toBe(450)
    expect(amountInMonth(line, '2026-08')).toBe(500) // 5, 12, 19, 26 + the moved one
  })
})

describe('scheduledEntries (assumed actuals)', () => {
  it('turns series into transactions within the plan FY, excluding spending budgets', () => {
    const entries = scheduledEntries(plan, household, '2026-07-01', '2026-07-31')
    expect(entries.map((e) => [e.date, e.tx.type, e.tx.paidBy])).toEqual([
      ['2026-07-01', 'expense', 'a'],
      ['2026-07-15', 'income', 'b'],
      ['2026-07-15', 'expense', 'a'],
      ['2026-07-29', 'expense', 'a'],
    ])
    // Clipped to FY2027 (Jul 2026 – Jun 2027)
    expect(scheduledEntries(plan, household, '2027-07-01', '2027-07-31')).toEqual([])
  })

  it('creates balances only when a person pays a shared bill, not when paid from joint money', () => {
    const july = scheduledEntries(plan, household, '2026-07-01', '2026-07-14').map((e) => e.tx)
    expect(jointBalances(july, [], ctx)).toEqual({ a: 500_00, b: -500_00 })
    const fromJoint = july.map((tx) => ({ ...tx, paidBy: JOINT_PAYER }))
    expect(jointBalances(fromJoint, [], ctx)).toEqual({ a: 0, b: 0 })
  })

  it('reflects a skipped occurrence and can restore it', () => {
    const skipped = setOccurrenceException(plan, 'recurring', 'rent', '2026-07-15', { skip: true }, t)
    expect(scheduledEntries(skipped, household, '2026-07-01', '2026-07-31').filter((e) => e.kind === 'recurring')).toHaveLength(2)
    const all = scheduledEntries(skipped, household, '2026-07-01', '2026-07-31', { includeSkipped: true })
    expect(all.find((e) => e.originalDate === '2026-07-15' && e.kind === 'recurring')?.skipped).toBe(true)
    const restored = setOccurrenceException(skipped, 'recurring', 'rent', '2026-07-15', null, t)
    expect(restored.recurring[0].exceptions).toBeUndefined()
  })
})

describe('series operations', () => {
  it('"this and following" ends the old series and starts a new one with the change', () => {
    const withLaterException = setOccurrenceException(plan, 'recurring', 'rent', '2026-09-09', { amount: 1 }, t)
    const next = splitSeriesAt(withLaterException, 'recurring', 'rent', '2026-08-12', { amount: 1100_00 }, 'rent-2', t)
    const [old, created] = next.recurring
    expect(old.schedule.endDate).toBe('2026-08-11')
    expect(old.exceptions).toBeUndefined()
    expect(created).toMatchObject({ id: 'rent-2', amount: 1100_00, schedule: { startDate: '2026-08-12' } })
    expect(Object.keys(created.exceptions ?? {})).toEqual(['2026-09-09'])
    expect(amountInMonth(old, '2026-07')).toBe(3 * 1000_00) // 1, 15, 29 Jul unchanged
    expect(amountInMonth(old, '2026-08')).toBe(0) // next was 12 Aug – now in the new series
    expect(amountInMonth(created, '2026-08')).toBe(2 * 1100_00) // 12 and 26 Aug
  })

  it('"delete this and following" ends the series, or removes it when at the first occurrence', () => {
    expect(endSeriesBefore(plan, 'recurring', 'rent', '2026-08-12', t).recurring[0].schedule.endDate).toBe('2026-08-11')
    expect(endSeriesBefore(plan, 'recurring', 'rent', '2026-07-01', t).recurring).toEqual([])
  })

  it('copies a plan into the next FY without ended series or exceptions', () => {
    const ended = endSeriesBefore(plan, 'recurring', 'rent', '2026-08-12', t)
    const withEx = setOccurrenceException(ended, 'incomes', 'pay', '2026-07-15', { amount: 1 }, t)
    let n = 0
    const next = copyPlan(withEx, 2028, '2027-07-01', () => `new-${++n}`, t)
    expect(next.fy).toBe(2028)
    expect(next.recurring).toEqual([])
    expect(next.incomes).toHaveLength(1)
    expect(next.incomes[0]).toMatchObject({ id: 'new-1', exceptions: undefined })
  })
})

describe('carrying series into the next financial year', () => {
  it('finds series that continue past 30 June and adds them once, linked to the original', () => {
    const fy28: PlanDoc = { ...createPlan(2028) }
    expect(ongoingSeries(plan, fy28, '2027-07-01').map((x) => x.item.id)).toEqual(['pay', 'rent', 'spend'])
    let n = 0
    const carried = carryOver(plan, fy28, '2027-07-01', () => `c${++n}`, t)
    expect(carried.recurring[0]).toMatchObject({ id: 'c2', copiedFrom: 'rent' })
    expect(ongoingSeries(plan, carried, '2027-07-01')).toEqual([])
    // A series that ended before the new FY is not carried
    const ended = endSeriesBefore(plan, 'recurring', 'rent', '2026-08-12', t)
    expect(ongoingSeries(ended, fy28, '2027-07-01').map((x) => x.item.id)).toEqual(['pay', 'spend'])
    expect(scheduledEntries(carried, household, '2027-07-01', '2027-07-31').some((e) => e.itemId === 'c2')).toBe(true)
  })
})

describe('transfers between accounts', () => {
  const h = createHousehold('T', [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
  ])
  h.accounts.push({ id: 'fund', name: 'Fund', kind: 'managed-fund', ownership: { type: 'joint' }, archived: false })
  const tr = (id: string, from: string, to: string) =>
    stamp<TransferSeries>({ id, name: id, amount: 500_00, schedule: { frequency: 'monthly', startDate: '2026-07-25' }, fromAccountId: from, toAccountId: to }, 'a')
  const p: PlanDoc = { ...createPlan(2027), transfers: [tr('invest', 'a-joint', 'fund'), tr('shuffle', 'a-everyday-a', 'a-joint')] }

  it('creates transfer occurrences that are neither income nor spending', () => {
    const entries = scheduledEntries(p, h, '2026-07-01', '2026-07-31')
    expect(entries.map((e) => [e.tx.type, e.tx.accountId, e.tx.toAccountId])).toEqual([
      ['transfer', 'a-joint', 'fund'],
      ['transfer', 'a-everyday-a', 'a-joint'],
    ])
    const f = actualMonth(entries.map((e) => e.tx), h, '2026-07', { kind: 'household' }, ctx)
    expect(f).toMatchObject({ income: 0, expenses: 0, savings: 500_00 }) // only the transfer into the managed fund counts as saved
    expect(jointBalances(entries.map((e) => e.tx), [], ctx)).toEqual({ a: 0, b: 0 })
  })

  it('projects money moved into investments as planned savings', () => {
    expect(projectMonth(p, h, '2026-08', { kind: 'household' }, ctx).savings).toBe(500_00)
  })

  it('lets one occurrence (or this & following) use a different category, account and owner', () => {
    const plan: PlanDoc = { ...createPlan(2027), recurring: [rent] }
    const mine = { type: 'personal', personId: 'a' } as const
    const one = setOccurrenceException(plan, 'recurring', 'rent', '2026-07-15', { categoryId: 'cat-home', accountId: 'acc-card', ownership: mine }, t)
    const [first, second] = scheduledEntries(one, household, '2026-07-01', '2026-07-31')
    expect(first.tx).toMatchObject({ categoryId: 'cat-rent', ownership: rent.ownership })
    expect(second.tx).toMatchObject({ categoryId: 'cat-home', accountId: 'acc-card', ownership: mine })

    const following = splitSeriesAt(plan, 'recurring', 'rent', '2026-07-29', { categoryId: 'cat-home', accountId: 'acc-card', ownership: mine }, 'rent-2', t)
    const later = following.recurring.find((r) => r.id === 'rent-2')!
    expect(later).toMatchObject({ categoryId: 'cat-home', accountId: 'acc-card', ownership: mine, copiedFrom: 'rent' })
    expect(following.recurring.find((r) => r.id === 'rent')!.schedule.endDate).toBe('2026-07-28')
  })
})
