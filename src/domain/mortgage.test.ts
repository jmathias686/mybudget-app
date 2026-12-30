import { describe, expect, it } from 'vitest'
import { accountMoney } from './accounts'
import { createHousehold } from './defaults'
import { loanStatus, repaymentDates, requiredRepayment, simulateLoan } from './mortgage'
import { stamp } from './records'
import type { Loan, Transaction } from './schema'

describe('repaymentDates', () => {
  it('anchors fortnightly and month-end schedules', () => {
    expect(repaymentDates('2026-07-03', 'fortnightly', '2026-12-01', '2026-12-31')).toEqual(['2026-12-04', '2026-12-18'])
    expect(repaymentDates('2026-01-31', 'monthly', '2026-02-01', '2026-04-30')).toEqual(['2026-02-28', '2026-03-31', '2026-04-30'])
  })
})

describe('simulateLoan (daily interest)', () => {
  it('accrues interest daily on balance minus offset, debited at each repayment', () => {
    // $500k, offset $50k, 6% p.a.; 31 days from 1 Jan to the 1 Feb repayment: 450,000 × 0.06 × 31 / 365 = $2,293.15
    const sim = simulateLoan({
      balance: 500_000_00,
      start: '2026-01-01',
      annualRatePct: 6,
      repayment: 3_000_00,
      frequency: 'monthly',
      anchor: '2026-02-01',
      offset: 50_000_00,
      until: '2026-02-02',
    })
    expect(sim.periods[0]).toMatchObject({ date: '2026-02-01', interest: 2_293_15, principal: 3_000_00 - 2_293_15 })
  })

  it('debits interest on a monthly charge day when repayments are fortnightly', () => {
    const sim = simulateLoan({
      balance: 100_000_00,
      start: '2026-03-01',
      annualRatePct: 7.3, // 0.02% per day -> $20/day
      repayment: 1_000_00,
      frequency: 'fortnightly',
      anchor: '2026-03-10',
      interestChargeDay: 31,
      until: '2026-04-08',
    })
    // Charge day 31 is capped to the 28th, so the 10 and 24 Mar repayments carry no interest; the 7 Apr one carries March's:
    // 2–10 Mar 9 × $20 + 11–24 Mar 14 × $19.80 (after $1k repaid) + 25–28 Mar 4 × $19.60 = $535.60
    expect(sim.periods.map((p) => p.interest)).toEqual([0, 0, 535_60])
  })

  it('matches a standard 30-year amortisation without offset', () => {
    const repayment = requiredRepayment(500_000_00, 6, 360, 12)
    const sim = simulateLoan({ balance: 500_000_00, start: '2026-01-01', annualRatePct: 6, repayment, frequency: 'monthly', anchor: '2026-02-01' })
    // Daily interest (365-day year) differs slightly from 1/12 per month, so allow a couple of months either side.
    expect(sim.periods.length).toBeGreaterThanOrEqual(358)
    expect(sim.periods.length).toBeLessThanOrEqual(362)
  })

  it('pays nothing off when the offset covers the loan, and stops when repayments are below interest', () => {
    expect(simulateLoan({ balance: 10_000_00, start: '2026-01-01', annualRatePct: 6, repayment: 1_000_00, frequency: 'monthly', anchor: '2026-01-15', offset: 20_000_00 }).totalInterest).toBe(0)
    expect(simulateLoan({ balance: 500_000_00, start: '2026-01-01', annualRatePct: 6, repayment: 1_000_00, frequency: 'monthly', anchor: '2026-01-15' }).payoffDate).toBeNull()
  })
})

describe('loanStatus', () => {
  const loan: Loan = {
    id: 'l',
    name: 'Home loan',
    ownership: { type: 'joint' },
    balance: 600_000_00,
    balanceAsOf: '2026-12-01',
    repaymentStartDate: '2026-12-11',
    annualRatePct: 6,
    repaymentType: 'principal-and-interest',
    repayment: 1_850_00,
    repaymentFrequency: 'fortnightly',
    termEndDate: '2056-12-01',
    offsetAccountIds: ['off'],
    countRepayments: true,
    archived: false,
  }

  it('assumes the offset stays put unless growth is requested', () => {
    const flat = loanStatus(loan, 40_000_00, 2_000_00, '2026-12-01')
    const growing = loanStatus(loan, 40_000_00, 2_000_00, '2026-12-01', { includeOffsetGrowth: true })
    expect(flat.netDebt).toBe(560_000_00)
    expect(flat.interestSavedPerMonth).toBe(200_00)
    expect(flat.withOffset.periods.at(-1)!.offset).toBe(40_000_00)
    expect(growing.payoffDate! < flat.payoffDate!).toBe(true)
    expect(flat.repaymentToKeepTerm!).toBeLessThan(loan.repayment)
  })

  it('rolls the balance forward through repayments since the last update', () => {
    const s = loanStatus(loan, 0, 0, '2027-01-08')
    // 11 Dec covers 10 days' interest (~$986), then 25 Dec & 8 Jan ~$1,381 each: ~$1,802 principal repaid in total
    expect(s.estimatedBalance).toBeLessThan(600_000_00 - 1_750_00)
    expect(s.estimatedBalance).toBeGreaterThan(600_000_00 - 1_850_00)
  })
})

describe('accountMoney', () => {
  it('adds every flow since the balance snapshot: income in, spending out, transfers and goal savings', () => {
    const h = createHousehold('T', [{ id: 'a', name: 'A' }])
    h.accounts.push({ id: 'off', name: 'Offset', kind: 'offset', ownership: { type: 'joint' }, balance: 30_000_00, balanceAsOf: '2026-11-30', archived: false })
    h.buckets = h.buckets.map((b) => (b.id === 'b-emergency' ? { ...b, accountId: 'off' } : b))
    const tx = (t: Partial<Transaction>) =>
      stamp<Transaction>({ id: crypto.randomUUID(), date: '2026-12-10', type: 'expense', amount: 0, description: '', paidBy: 'a', ownership: { type: 'personal', personId: 'a' }, ...t }, 'a')
    const flows = [
      tx({ type: 'income', amount: 5_000_00, accountId: 'off' }),
      tx({ type: 'expense', amount: 2_000_00, accountId: 'off' }),
      tx({ type: 'savings', amount: 400_00, bucketId: 'b-emergency', accountId: 'a-everyday-a' }),
      tx({ type: 'transfer', amount: 1_000_00, accountId: 'off', toAccountId: 'a-joint' }),
      tx({ type: 'income', amount: 9_999_00, accountId: 'off', date: '2026-11-20' }), // before the snapshot
    ]
    expect(accountMoney(h.accounts.at(-1)!, h, flows, '2026-12-31')).toBe(30_000_00 + 5_000_00 - 2_000_00 + 400_00 - 1_000_00)
    expect(accountMoney(h.accounts.find((a) => a.id === 'a-joint')!, h, flows, '2026-12-31')).toBe(1_000_00)
  })
})
