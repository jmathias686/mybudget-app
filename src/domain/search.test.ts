import { describe, expect, it } from 'vitest'
import { buildDemoData } from './demo'
import { searchAll } from './search'

const demo = buildDemoData('2026-12-30')
const fyOf = () => demo.plan.fy
const find = (q: string) => searchAll(q, demo.household, { [demo.plan.fy]: demo.plan }, demo.ledgers, fyOf)

describe('search', () => {
  it('needs two characters and every word to match', () => {
    expect(find('g')).toEqual([])
    expect(find('zzzzqq')).toEqual([])
    const both = find('dinner out')
    expect(both.length).toBeGreaterThan(0)
    expect(both.every((r) => /dinner/i.test(r.title + r.detail))).toBe(true)
  })

  it('finds transactions, regular items, accounts, categories, goals and loans, with where to open them', () => {
    const groups = (q: string) => [...new Set(find(q).map((r) => r.group))]
    expect(groups('groceries')).toEqual(expect.arrayContaining(['Regular items', 'Categories']))
    expect(groups('offset')).toEqual(expect.arrayContaining(['Accounts']))
    expect(groups('home')).toEqual(expect.arrayContaining(['Goals', 'Loans']))
    const loan = find('home loan').find((r) => r.group === 'Loans')!
    expect(loan.to).toBe('/mortgage')
    const tx = find('lunch').find((r) => r.group === 'Transactions')!
    expect(tx.to).toMatch(/^\/transactions\?q=Lunch&month=\d{4}-\d{2}$/)
    expect(tx.fy).toBe(2027)
  })

  it('matches amounts and caps each group', () => {
    expect(find('1950').some((r) => r.group === 'Regular items')).toBe(true)
    const counts = new Map<string, number>()
    for (const r of find('an')) counts.set(r.group, (counts.get(r.group) ?? 0) + 1)
    expect([...counts.values()].every((n) => n <= 8)).toBe(true)
  })
})
