import { describe, expect, it } from 'vitest'
import { createHousehold } from './defaults'
import { accountBalance, loanStatus, requiredRepayment, simulateLoan } from './mortgage'
import { stamp } from './records'
import type { Loan, Transaction } from './schema'

describe('simulateLoan', () => {
  it('repays a standard P&I loan over its term', () => {
    // $500k, 6% p.a., 30 years monthly -> ~$2,997.75/month
    const repayment = requiredRepayment(500_000_00, 6, 360, 12)
    expect(repayment).toBeGreaterThan(2_997_00)
    expect(repayment).toBeLessThan(2_998_00)
    const sim = simulateLoan({ balance: 500_000_00, annualRatePct: 6, repayment, periodsPerYear: 12 })
    expect(sim.payoffPeriods).toBe(360)
    expect(sim.periods[0].interest).toBe(2_500_00) // 500k × 6% / 12
  })

  it('charges interest only on balance minus offset, so the loan finishes earlier', () => {
    const base = { balance: 500_000_00, annualRatePct: 6, repayment: 2_998_00, periodsPerYear: 12 }
    const noOffset = simulateLoan(base)
    const withOffset = simulateLoan({ ...base, offset: 50_000_00 })
    expect(withOffset.periods[0].interest).toBe(2_250_00) // (500k − 50k) × 0.5%
    expect(withOffset.payoffPeriods!).toBeLessThan(noOffset.payoffPeriods!)
    expect(withOffset.totalInterest).toBeLessThan(noOffset.totalInterest)
  })

  it('never repays an interest-only loan and caps interest at zero when offset exceeds the balance', () => {
    expect(simulateLoan({ balance: 100_000_00, annualRatePct: 6, repayment: 0, periodsPerYear: 12, interestOnly: true, maxPeriods: 24 }).payoffPeriods).toBeNull()
    expect(simulateLoan({ balance: 10_000_00, annualRatePct: 6, repayment: 1_000_00, periodsPerYear: 12, offset: 20_000_00 }).totalInterest).toBe(0)
  })
})

describe('loanStatus', () => {
  const loan: Loan = {
    id: 'l',
    name: 'Home loan',
    ownership: { type: 'joint' },
    balance: 600_000_00,
    balanceAsOf: '2026-12-01',
    annualRatePct: 6,
    repaymentType: 'principal-and-interest',
    repayment: 1_850_00,
    repaymentFrequency: 'fortnightly',
    termEndDate: '2056-12-01',
    offsetAccountIds: ['off'],
    archived: false,
  }

  it('reports offset savings and a lower repayment that keeps the same end date', () => {
    const s = loanStatus(loan, 40_000_00, 1_000_00, '2026-12-01')
    expect(s.estimatedBalance).toBe(600_000_00)
    expect(s.netDebt).toBe(560_000_00)
    expect(s.interestSavedPerMonth).toBe(200_00) // 40k × 6% / 12
    expect(s.interestSaved).toBeGreaterThan(0)
    expect(s.periodsSaved!).toBeGreaterThan(0)
    expect(s.repaymentToKeepTerm!).toBeLessThan(loan.repayment)
  })

  it('rolls the balance forward from the last snapshot', () => {
    const s = loanStatus(loan, 0, 0, '2027-12-01')
    expect(s.estimatedBalance).toBeLessThan(600_000_00)
    expect(s.estimatedBalance).toBeGreaterThan(585_000_00) // ~$465 principal per fortnight
  })
})

describe('accountBalance', () => {
  it('adds savings into goals held in the account since the last balance snapshot', () => {
    const h = createHousehold('T', [{ id: 'a', name: 'A' }])
    h.accounts.push({ id: 'off', name: 'Offset', kind: 'offset', ownership: { type: 'joint' }, balance: 30_000_00, balanceAsOf: '2026-11-30', archived: false })
    h.buckets = h.buckets.map((b) => (b.id === 'b-emergency' ? { ...b, accountId: 'off' } : b))
    const save = (date: string, bucketId: string, amount: number) =>
      stamp<Transaction>({ id: date + bucketId, date, type: 'savings', amount, description: '', bucketId, paidBy: 'a', ownership: { type: 'joint', split: { method: 'equal' } } }, 'a')
    const actuals = [save('2026-11-20', 'b-emergency', 500_00), save('2026-12-20', 'b-emergency', 400_00), save('2026-12-20', 'b-travel', 999_00), save('2027-01-20', 'b-emergency', 400_00)]
    expect(accountBalance(h.accounts.at(-1)!, h, actuals, '2026-12-31')).toBe(30_400_00)
  })
})
