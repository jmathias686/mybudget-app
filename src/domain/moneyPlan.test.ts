import { describe, expect, it } from 'vitest'
import { buildDemoData } from './demo'
import { fyMonths } from './dates'
import { moneyPlan, spendingMoney } from './moneyPlan'
import { buildSplitContext } from './projections'
import { stamp } from './records'
import type { Allocation, Bucket, Transaction } from './schema'

const demo = buildDemoData('2026-12-30')
const ctx = buildSplitContext(demo.household, demo.plan, demo.plan.fy)
const household = demo.household

describe('money plan', () => {
  it('splits income into bills, savings, spending money and what is not yet planned', () => {
    const mp = moneyPlan(demo.plan, household, fyMonths(demo.plan.fy, 7), { kind: 'household' }, ctx, '2026-12-30')
    expect(mp.income - mp.bills - mp.savings.total - mp.spending.total).toBe(mp.notPlanned)
    expect(mp.spending.pots.map((p) => p.owner).sort()).toEqual(household.people.map((p) => p.id).sort())
    expect(mp.savings.goals.every((g) => g.bucket.kind !== 'spending')).toBe(true)
    expect(mp.savings.total).toBe(mp.savings.goals.reduce((s, g) => s + g.amount, 0) + mp.savings.invested)
  })

  it('tracks each spending pot this month, with joint one-off spending drawing the shared pot', () => {
    const shared: Bucket = { id: 'b-shared', name: 'Shared spending', kind: 'spending', ownership: { type: 'joint', split: { method: 'household-default' } }, openingBalance: 0, colour: '#000', archived: false }
    const hh = { ...household, buckets: [...household.buckets, shared] }
    const alloc = stamp<Allocation>({ id: 'al', bucketId: 'b-shared', amount: 1000_00, schedule: { frequency: 'monthly', startDate: '2026-07-01' }, ownership: shared.ownership }, 'x', '')
    const plan = { ...demo.plan, allocations: [...demo.plan.allocations, alloc] }
    const [alex] = household.people
    const tx = (id: string, amount: number, ownership: Transaction['ownership']) =>
      stamp<Transaction>({ id, date: '2026-12-10', type: 'expense', amount, description: id, categoryId: 'cat-eating-out', paidBy: alex.id, ownership }, 'x', '')
    const oneOffs = [tx('dinner', 120_00, shared.ownership), tx('shoes', 80_00, { type: 'personal', personId: alex.id })]

    const pots = spendingMoney(plan, hh, oneOffs, '2026-12-30', { kind: 'household' }, ctx)
    const sharedPot = pots.find((p) => p.owner === 'shared')!
    expect(sharedPot).toMatchObject({ planned: 1000_00, spent: 120_00, left: 880_00 })
    expect(pots.find((p) => p.owner === alex.id)!.spent).toBe(80_00)
    expect(sharedPot.perDay).toBe(Math.floor(880_00 / 2))
  })
})
