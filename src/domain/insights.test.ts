import { describe, expect, it } from 'vitest'
import { jointBalances } from './balances'
import { createHousehold, createPlan } from './defaults'
import { cashFlowForecast, forecastEntries } from './forecast'
import { budgetStatuses, collapseChains, compareMonths, projectEofy, safeToSpend, summariseSeries } from './insights'
import { netWorthSeries, shouldRecord, takeSnapshot, withSnapshot } from './networth'
import { buildSplitContext, fySeries } from './projections'
import { stamp } from './records'
import { scheduledEntries, setOccurrenceException, splitSeriesAt } from './scheduled'
import type { IncomeSource, PlanDoc, RecurringItem, Transaction, TransferSeries } from './schema'
import { scopedAmount } from './splits'

const t = { actor: 'a', now: '2026-07-01T00:00:00Z' }
const household = createHousehold('T', [
  { id: 'a', name: 'A' },
  { id: 'b', name: 'B' },
])
household.accounts = household.accounts.map((acc) => ({ ...acc, balance: 1_000_00, balanceAsOf: '2026-06-30' }))

const pay = stamp<IncomeSource>(
  { id: 'pay', personId: 'a', name: 'Pay', netAmount: 4_000_00, schedule: { frequency: 'monthly', startDate: '2026-07-15' }, accountId: 'a-everyday-a' },
  'a',
)
const power = stamp<RecurringItem>(
  {
    id: 'power',
    name: 'Power',
    categoryId: 'cat-electricity',
    amount: 300_00,
    schedule: { frequency: 'monthly', startDate: '2026-07-05' },
    ownership: { type: 'joint', split: { method: 'equal' } },
    accountId: 'a-everyday-a',
    estimate: true,
  },
  'a',
)
const net = stamp<RecurringItem>(
  {
    id: 'net',
    name: 'Internet',
    categoryId: 'cat-internet',
    amount: 85_00,
    schedule: { frequency: 'monthly', startDate: '2026-07-20' },
    ownership: { type: 'personal', personId: 'a' },
    accountId: 'a-everyday-a',
  },
  'a',
)
const sweep = stamp<TransferSeries>(
  { id: 'sweep', name: 'Sweep', amount: 4_500_00, schedule: { frequency: 'monthly', startDate: '2026-07-16' }, fromAccountId: 'a-everyday-a', toAccountId: 'a-joint' },
  'a',
)
const base: PlanDoc = { ...createPlan(2027), incomes: [pay], recurring: [power, net], transfers: [sweep], categoryBudgets: { 'cat-groceries': 600_00 } }
const ctx = buildSplitContext(household, base, 2027)
const oneOff = (date: string, amount: number, categoryId = 'cat-groceries', paidBy = 'a'): Transaction =>
  stamp<Transaction>({ id: date + amount, date, type: 'expense', amount, description: '', categoryId, paidBy, ownership: { type: 'personal', personId: 'a' } }, 'a')

describe('series summaries', () => {
  it('shows monthly/annual equivalents, next date, price changes and unconfirmed estimates', () => {
    const plan = splitSeriesAt(base, 'recurring', 'net', '2026-09-20', { amount: 89_00 }, 'net-2', t)
    const confirmed = setOccurrenceException(plan, 'recurring', 'power', '2026-08-05', { amount: 280_00 }, t)
    const list = summariseSeries({ 2027: confirmed }, 2027, household, '2026-10-01')
    const internet = list.find((s) => s.item.id === 'net-2')!
    expect(internet).toMatchObject({ amount: 89_00, monthly: 89_00, annual: 12 * 89_00, previousAmount: 85_00, next: '2026-10-20', status: 'active' })
    expect(list.find((s) => s.item.id === 'net')!.status).toBe('ended')
    expect(list.find((s) => s.item.id === 'power')!.needsConfirm).toEqual(['2026-07-05', '2026-09-05'])
  })
})

describe('safe to spend', () => {
  it('subtracts bills (paid and due), savings and one-off spending from the month’s income', () => {
    const entries = scheduledEntries(base, household, '2026-07-01', '2027-06-30')
    const s = safeToSpend([oneOff('2026-07-10', 120_00)], entries, household, '2026-07-18', { kind: 'household' }, ctx)
    expect(s).toMatchObject({ income: 4_000_00, bills: 385_00, billsDue: 85_00, savings: 0, spent: 120_00, safe: 4_000_00 - 385_00 - 120_00 })
    expect(s.daysLeft).toBe(14)
  })
})

describe('category budgets', () => {
  it('flags categories over budget or on pace to exceed it', () => {
    const s = budgetStatuses({ 'cat-groceries': 600_00, 'cat-internet': 100_00 }, [oneOff('2026-07-05', 300_00)], scheduledEntries(base, household, '2026-07-01', '2026-07-31'), '2026-07', '2026-07-10')
    const groceries = s.find((x) => x.categoryId === 'cat-groceries')!
    expect(groceries.status).toBe('warn') // $300 in 10 days -> ~$930 by month end
    expect(groceries.projected).toBe(300_00 + Math.round((300_00 / 10) * 21))
    expect(s.find((x) => x.categoryId === 'cat-internet')).toMatchObject({ spent: 0, projected: 85_00, status: 'ok' })
  })
})

describe('trends & EOFY', () => {
  const entries = scheduledEntries(base, household, '2026-07-01', '2027-06-30')
  const oneOffs = [oneOff('2026-07-10', 200_00), oneOff('2026-08-10', 400_00)]
  const actuals = [...oneOffs, ...entries.filter((e) => e.date <= '2026-09-15').map((e) => e.tx)]
  const rows = fySeries(base, actuals, household, 2027, { kind: 'household' }, ctx)

  it('compares a month with the previous one and the 3-month average', () => {
    const c = compareMonths(rows, '2026-08').find((x) => x.categoryId === 'cat-groceries')!
    expect(c).toEqual({ categoryId: 'cat-groceries', current: 400_00, previous: 200_00, avg3: 200_00 })
  })

  it('projects the FY from actuals plus remaining schedule and average one-off spending', () => {
    const p = projectEofy(base, household, rows.map((r) => r.month), oneOffs, entries, new Map(), '2026-09-15', { kind: 'household' }, ctx)
    expect(p.discretionaryPerMonth).toBe(300_00) // (200 + 400) / 2 completed months
    expect(p.total.income).toBe(12 * 4_000_00)
    expect(p.total.expenses).toBe(12 * 385_00 + 600_00 + Math.round(300_00 * (9 + 15 / 30)))
  })
})

describe('cash-flow forecast', () => {
  it('projects balances, warns before an account goes negative, and continues into next FY without a plan', () => {
    const entries = forecastEntries({ 2027: base }, household, '2026-07-01', '2027-08-31')
    expect(entries.some((e) => e.date === '2027-07-15' && e.tx.type === 'income')).toBe(true)
    const f = cashFlowForecast(household, entries, new Map([['a-everyday-a', 500_00], ['a-joint', 0]]), '2026-07-01', '2026-08-31')
    // 5 Jul power −300 → 200; 15 Jul pay +4,000; 16 Jul sweep −4,500 → −300 → warning
    expect(f.warnings[0]).toMatchObject({ accountId: 'a-everyday-a', date: '2026-07-16', balance: -300_00 })
    expect(f.points.at(-1)!.byAccount['a-joint']).toBe(9_000_00)
  })
})

describe('turning off splits', () => {
  it('hides joint items from person views and creates no balances', () => {
    const off = { ...ctx, splitsEnabled: false }
    const joint = { type: 'joint' as const, split: { method: 'equal' as const } }
    expect(scopedAmount(100_00, joint, { kind: 'person', personId: 'a' }, off)).toBe(0)
    expect(scopedAmount(100_00, joint, { kind: 'household' }, off)).toBe(100_00)
    const tx = stamp<Transaction>({ id: 'x', date: '2026-07-01', type: 'expense', amount: 100_00, description: '', paidBy: 'a', ownership: joint }, 'a')
    expect(jointBalances([tx], [], off)).toEqual({ a: 0, b: 0 })
  })
})

describe('net worth snapshots', () => {
  it('records once a week at most and nets accounts against loans', () => {
    const h = structuredClone(household)
    h.loans = [
      { id: 'l', name: 'Loan', ownership: { type: 'joint' }, balance: 100_000_00, balanceAsOf: '2026-07-01', annualRatePct: 6, repaymentType: 'principal-and-interest', repayment: 1_000_00, repaymentFrequency: 'monthly', offsetAccountIds: [], countRepayments: true, archived: false },
    ]
    const snap = takeSnapshot(h, [], '2026-07-01', '2026-07-01T00:00:00Z')
    const doc = withSnapshot(null, '2026-07', snap)
    expect(shouldRecord(doc, '2026-07-05')).toBe(false)
    expect(shouldRecord(doc, '2026-07-08')).toBe(true)
    expect(shouldRecord(doc, '2026-08-01')).toBe(true)
    const [p] = netWorthSeries(doc, h)
    expect(p).toMatchObject({ cash: 3 * 1_000_00, mortgage: 100_000_00, property: 0, net: 3 * 1_000_00 - 100_000_00 })
    h.loans[0].propertyValue = 500_000_00
    expect(netWorthSeries(doc, h)[0].net).toBe(3 * 1_000_00 + 500_000_00 - 100_000_00)
  })
})

describe('collapsing series chains', () => {
  it('shows one row per chain: the member in effect today, with a scheduled change noted', () => {
    const plan = splitSeriesAt(base, 'recurring', 'net', '2026-09-20', { amount: 89_00 }, 'net-2', t)
    const before = collapseChains(summariseSeries({ 2027: plan }, 2027, household, '2026-08-01'), '2026-08-01').filter((s) => s.kind === 'recurring')
    expect(before.map((s) => [s.item.id, s.upcomingChange?.amount])).toEqual([
      ['power', undefined],
      ['net', 89_00],
    ])
    const after = collapseChains(summariseSeries({ 2027: plan }, 2027, household, '2026-10-01'), '2026-10-01').filter((s) => s.kind === 'recurring')
    expect(after.map((s) => s.item.id)).toEqual(['power', 'net-2'])
  })
})
