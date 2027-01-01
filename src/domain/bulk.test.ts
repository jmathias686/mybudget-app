import { describe, expect, it } from 'vitest'
import { applyBulkPatch, byMonth, countChanged } from './bulk'
import { createHousehold } from './defaults'
import { stamp } from './records'
import type { Transaction } from './schema'

const { categories } = createHousehold('T', [{ id: 'a', name: 'A' }])
const tx = (id: string, over: Partial<Transaction>) =>
  stamp<Transaction>({ id, date: '2026-12-10', type: 'expense', amount: 100, description: id, paidBy: 'a', categoryId: 'cat-groceries', ownership: { type: 'personal', personId: 'a' }, ...over }, 'a', '')

describe('bulk edit', () => {
  it('changes category only on entries of a matching kind, and owner only where it makes sense', () => {
    const groceries = applyBulkPatch(tx('e', {}), { categoryId: 'cat-eating-out' }, categories)
    expect(groceries.categoryId).toBe('cat-eating-out')
    // an income entry can't take an expense category
    expect(applyBulkPatch(tx('i', { type: 'income', categoryId: 'cat-salary' }), { categoryId: 'cat-eating-out' }, categories).categoryId).toBe('cat-salary')
    const joint = { type: 'joint', split: { method: 'equal' } } as const
    expect(applyBulkPatch(tx('i', { type: 'income', categoryId: 'cat-salary' }), { ownership: joint }, categories).ownership.type).toBe('personal')
    expect(applyBulkPatch(tx('e', {}), { ownership: joint, accountId: '', paidBy: 'joint' }, categories)).toMatchObject({ ownership: joint, paidBy: 'joint', accountId: undefined })
  })

  it('counts what would change and groups by ledger month', () => {
    const list = [tx('a', {}), tx('b', { categoryId: 'cat-eating-out' }), tx('c', { date: '2027-01-02' })]
    expect(countChanged(list, { categoryId: 'cat-eating-out' }, categories)).toBe(2)
    expect([...byMonth(list).keys()]).toEqual(['2026-12', '2027-01'])
  })
})
