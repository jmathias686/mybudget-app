import { describe, expect, it } from 'vitest'
import { jointBalances, settleUp } from './balances'
import { createHousehold, createPlan } from './defaults'
import { stamp } from './records'
import { actualMonth, allocatedPctOf, buildSplitContext, netOf, projectMonth, remainingOf } from './projections'
import type { Ownership, PlanDoc, Settlement, Transaction } from './schema'
import { allocateCents, freezeOwnership, scopedAmount, splitAmount, type SplitContext } from './splits'

const ctx: SplitContext = {
  personIds: ['a', 'b'],
  defaultSplit: { method: 'equal' },
  incomeWeights: { a: 6000, b: 4000 },
}
const joint = (method: 'equal' | 'income-ratio' | 'household-default' = 'household-default'): Ownership => ({
  type: 'joint',
  split: { method },
})

describe('splits', () => {
  it('allocates cents so shares always sum to the total', () => {
    expect(allocateCents(100, { a: 1, b: 1, c: 1 }, ['a', 'b', 'c'])).toEqual({ a: 34, b: 33, c: 33 })
    const parts = allocateCents(99_99, { a: 3, b: 7 }, ['a', 'b'])
    expect(parts.a + parts.b).toBe(99_99)
  })

  it('splits joint costs by rule and keeps personal costs whole', () => {
    expect(splitAmount(101, joint(), ctx)).toEqual({ a: 51, b: 50 })
    expect(splitAmount(1000, joint('income-ratio'), ctx)).toEqual({ a: 600, b: 400 })
    expect(splitAmount(1000, { type: 'joint', split: { method: 'weights', weights: { a: 70, b: 30 } } }, ctx)).toEqual({
      a: 700,
      b: 300,
    })
    expect(splitAmount(1000, { type: 'personal', personId: 'b' }, ctx)).toEqual({ b: 1000 })
  })

  it('scopes amounts to household, person or joint', () => {
    expect(scopedAmount(1000, joint('income-ratio'), { kind: 'person', personId: 'b' }, ctx)).toBe(400)
    expect(scopedAmount(1000, { type: 'personal', personId: 'a' }, { kind: 'joint' }, ctx)).toBe(0)
    expect(scopedAmount(1000, { type: 'personal', personId: 'a' }, { kind: 'household' }, ctx)).toBe(1000)
  })
})

describe('jointBalances', () => {
  const tx = (t: Partial<Transaction> & Pick<Transaction, 'amount' | 'paidBy' | 'ownership'>): Transaction =>
    stamp<Transaction>({ id: crypto.randomUUID(), date: '2026-07-01', type: 'expense', description: 'x', ...t }, 'a')

  it('tracks who owes whom across joint costs, paying for a partner and settlements', () => {
    const balances = jointBalances(
      [
        tx({ amount: 100_00, paidBy: 'a', ownership: joint('equal') }), // b owes a 50
        tx({ amount: 30_00, paidBy: 'b', ownership: { type: 'personal', personId: 'a' } }), // a owes b 30
        tx({ amount: 20_00, paidBy: 'b', ownership: { type: 'personal', personId: 'b' } }), // no effect
      ],
      [stamp({ id: 's', date: '2026-07-02', from: 'b', to: 'a', amount: 5_00 }, 'b')],
      ctx,
    )
    expect(balances).toEqual({ a: 15_00, b: -15_00 })
    expect(settleUp(balances)).toEqual([{ from: 'b', to: 'a', amount: 15_00 }])
  })

  it('keeps a settled balance settled after the default split changes (splits are frozen on actuals)', () => {
    const rent = tx({ amount: 2000_00, paidBy: 'a', ownership: freezeOwnership(joint('household-default'), ctx) })
    const settled = [stamp<Settlement>({ id: 's', date: '2026-07-31', from: 'b', to: 'a', amount: 1000_00 }, 'b')]
    expect(jointBalances([rent], settled, ctx)).toEqual({ a: 0, b: 0 })

    const nowByIncome: SplitContext = { ...ctx, defaultSplit: { method: 'income-ratio' } }
    expect(jointBalances([rent], settled, nowByIncome)).toEqual({ a: 0, b: 0 })
    // Without freezing, the same change would reopen the debt.
    const unfrozen = { ...rent, ownership: joint('household-default') }
    expect(jointBalances([unfrozen], settled, nowByIncome)).toEqual({ a: -200_00, b: 200_00 })
  })
})

describe('projections', () => {
  const household = createHousehold('Test', [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
  ])
  const plan: PlanDoc = {
    ...createPlan(2027),
    incomes: [
      stamp({ id: 'i1', personId: 'a', name: 'Pay', netAmount: 2000_00, schedule: { frequency: 'fortnightly', startDate: '2026-07-02' } }, 'a'),
      stamp({ id: 'i2', personId: 'b', name: 'Pay', netAmount: 4000_00, schedule: { frequency: 'monthly', startDate: '2026-07-15' } }, 'a'),
    ],
    recurring: [
      stamp({ id: 'r1', name: 'Rent', categoryId: 'cat-rent', amount: 1000_00, schedule: { frequency: 'fortnightly', startDate: '2026-07-01' }, ownership: joint('equal') }, 'a'),
      stamp({ id: 'r2', name: 'Gym', categoryId: 'cat-fitness', amount: 50_00, schedule: { frequency: 'monthly', startDate: '2026-07-05' }, ownership: { type: 'personal', personId: 'a' } }, 'a'),
    ],
    allocations: [
      stamp({ id: 'al1', bucketId: 'b-emergency', amount: 500_00, schedule: { frequency: 'monthly', startDate: '2026-07-20' }, ownership: joint('equal') }, 'a'),
      stamp({ id: 'al2', bucketId: 'b-spend-a', amount: 300_00, schedule: { frequency: 'monthly', startDate: '2026-07-20' }, ownership: { type: 'personal', personId: 'a' } }, 'a'),
    ],
  }
  const splitCtx = buildSplitContext(household, plan, 2027)

  it('derives the Budget-sheet rows for a 3-pay month', () => {
    // July 2026: A paid 3× (2, 16, 30), rent 3× (1, 15, 29)
    const f = projectMonth(plan, household, '2026-07', { kind: 'household' }, splitCtx)
    expect(f.income).toBe(3 * 2000_00 + 4000_00)
    expect(f.expenses).toBe(3 * 1000_00 + 50_00)
    expect(f.housing).toBe(3000_00)
    expect(f.savings).toBe(500_00)
    expect(f.spending).toBe(300_00)
    expect(netOf(f)).toBe(10_000_00 - 3_050_00)
    expect(remainingOf(f)).toBe(6_950_00 - 800_00)
    expect(allocatedPctOf(f)).toBeCloseTo(800 / 6950)
  })

  it('shows a person their own items plus their share of joint items', () => {
    const f = projectMonth(plan, household, '2026-08', { kind: 'person', personId: 'b' }, splitCtx)
    expect(f.income).toBe(4000_00)
    expect(f.expenses).toBe(1000_00) // half of 2 rent payments, no gym
    expect(f.expensesByOwner).toEqual({ joint: 1000_00 })
  })

  it('aggregates actual transactions by type and category group', () => {
    const t = (type: Transaction['type'], amount: number, extra: Partial<Transaction> = {}) =>
      stamp<Transaction>(
        { id: crypto.randomUUID(), date: '2026-08-03', type, amount, description: '', paidBy: 'a', ownership: { type: 'personal', personId: 'a' }, ...extra },
        'a',
      )
    const f = actualMonth(
      [
        t('income', 2000_00),
        t('expense', 120_00, { categoryId: 'cat-groceries' }),
        t('savings', 300_00, { bucketId: 'b-emergency' }),
        t('expense', 999_00, { date: '2026-09-01' }),
      ],
      household,
      '2026-08',
      { kind: 'household' },
      splitCtx,
    )
    expect(f).toMatchObject({ income: 2000_00, expenses: 120_00, savings: 300_00, expensesByGroup: { Lifestyle: 120_00 } })
  })
})
