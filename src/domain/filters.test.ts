import { describe, expect, it } from 'vitest'
import { createHousehold, createPlan } from './defaults'
import { accountVisible, cleanFilters, filterPlan, goalVisible, matchesTransaction, NO_ACCOUNT, NO_FILTERS, type Filters } from './filters'
import { stamp } from './records'
import type { Account, RecurringItem, Transaction, TransferSeries } from './schema'

const household = createHousehold('T', [
  { id: 'a', name: 'A' },
  { id: 'b', name: 'B' },
])
const acct = (id: string, ownership: Account['ownership']): Account => ({ id, name: id, kind: 'everyday', ownership, archived: false })
household.accounts = [acct('a-card', { type: 'personal', personId: 'a' }), acct('joint', { type: 'joint' }), acct('offset', { type: 'joint' })]
household.buckets = household.buckets.map((g) => (g.id === 'b-home' ? { ...g, accountId: 'offset' } : g))

const t = { actor: 'a', now: '2026-12-31T00:00:00Z' }
const tx = (over: Partial<Transaction>): Transaction =>
  stamp<Transaction>(
    { id: 'x', date: '2026-12-01', type: 'expense', amount: 100, description: 'x', paidBy: 'a', ownership: { type: 'personal', personId: 'a' }, ...over },
    t.actor,
    t.now,
  )
const f = (over: Partial<Filters>): Filters => ({ ...NO_FILTERS, ...over })

describe('filters', () => {
  it('matches transactions by source or destination account, or no account', () => {
    const toHomeGoal = tx({ type: 'savings', bucketId: 'b-home', accountId: 'joint', categoryId: undefined })
    expect(matchesTransaction(toHomeGoal, f({ accountIds: ['offset'] }), household)).toBe(true)
    expect(matchesTransaction(toHomeGoal, f({ accountIds: ['joint'] }), household)).toBe(true)
    expect(matchesTransaction(toHomeGoal, f({ accountIds: ['a-card'] }), household)).toBe(false)
    expect(matchesTransaction(tx({}), f({ accountIds: [NO_ACCOUNT] }), household)).toBe(true)
    expect(matchesTransaction(tx({ accountId: 'a-card' }), f({ accountIds: [NO_ACCOUNT] }), household)).toBe(false)
  })

  it('matches categories or goals (either), and both filters must hold', () => {
    const groceries = tx({ categoryId: 'cat-groceries', accountId: 'a-card' })
    const saving = tx({ type: 'savings', bucketId: 'b-travel' })
    const what = f({ categoryIds: ['cat-groceries'], goalIds: ['b-travel'] })
    expect(matchesTransaction(groceries, what, household)).toBe(true)
    expect(matchesTransaction(saving, what, household)).toBe(true)
    expect(matchesTransaction(tx({ categoryId: 'cat-fuel' }), what, household)).toBe(false)
    expect(matchesTransaction(groceries, { ...what, accountIds: ['joint'] }, household)).toBe(false)
  })

  it('narrows the plan and its category budgets', () => {
    const plan = createPlan(2027)
    const series = (id: string, categoryId: string, accountId?: string) =>
      stamp<RecurringItem>(
        { id, name: id, categoryId, accountId, amount: 100, schedule: { frequency: 'monthly', startDate: '2026-07-01' }, ownership: { type: 'joint', split: { method: 'equal' } } },
        t.actor,
        t.now,
      )
    plan.recurring = [series('rent', 'cat-rent', 'joint'), series('phone', 'cat-phone', 'a-card')]
    plan.transfers = [
      stamp<TransferSeries>({ id: 'sweep', name: 'Sweep', amount: 100, schedule: { frequency: 'monthly', startDate: '2026-07-01' }, fromAccountId: 'joint', toAccountId: 'offset' }, t.actor, t.now),
    ]
    plan.categoryBudgets = { 'cat-rent': 1000, 'cat-phone': 500 }

    const byAccount = filterPlan(plan, f({ accountIds: ['offset'] }), household)
    expect(byAccount.recurring).toEqual([])
    expect(byAccount.transfers.map((x) => x.id)).toEqual(['sweep'])
    expect(byAccount.categoryBudgets).toEqual(plan.categoryBudgets)

    const byCategory = filterPlan(plan, f({ categoryIds: ['cat-phone'] }), household)
    expect(byCategory.recurring.map((x) => x.id)).toEqual(['phone'])
    expect(byCategory.transfers).toEqual([])
    expect(byCategory.categoryBudgets).toEqual({ 'cat-phone': 500 })
  })

  it('shows accounts and goals for the selected person (shared ones only while splits are on)', () => {
    const [aCard, joint] = household.accounts
    const personA = { kind: 'person' as const, personId: 'a' }
    expect(accountVisible(aCard, NO_FILTERS, personA, true)).toBe(true)
    expect(accountVisible(joint, NO_FILTERS, personA, true)).toBe(true)
    expect(accountVisible(joint, NO_FILTERS, personA, false)).toBe(false)
    expect(accountVisible(aCard, NO_FILTERS, { kind: 'joint' }, true)).toBe(false)
    expect(accountVisible(joint, f({ accountIds: ['a-card'] }), { kind: 'household' }, true)).toBe(false)

    const home = household.buckets.find((g) => g.id === 'b-home')!
    expect(goalVisible(home, f({ accountIds: ['offset'] }), { kind: 'household' }, true)).toBe(true)
    expect(goalVisible(home, f({ goalIds: ['b-travel'] }), { kind: 'household' }, true)).toBe(false)
  })

  it('drops filters for removed or archived items', () => {
    const hh = { ...household, accounts: household.accounts.map((a) => (a.id === 'joint' ? { ...a, archived: true } : a)) }
    expect(cleanFilters({ accountIds: ['joint', 'a-card', NO_ACCOUNT, 'gone'], categoryIds: ['nope'] }, hh)).toEqual({
      accountIds: ['a-card', NO_ACCOUNT],
      categoryIds: [],
      goalIds: [],
    })
  })
})
