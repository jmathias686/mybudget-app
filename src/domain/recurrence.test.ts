import { describe, expect, it } from 'vitest'
import { fyMonths, fyOf } from './dates'
import { amountInMonth, countInMonth, nextOccurrence, occurrences } from './recurrence'

describe('financial year helpers', () => {
  it('maps dates to an Australian FY (July start)', () => {
    expect(fyOf('2026-06-30', 7)).toBe(2026)
    expect(fyOf('2026-07-01', 7)).toBe(2027)
    expect(fyMonths(2027, 7)[0]).toBe('2026-07')
    expect(fyMonths(2027, 7)[11]).toBe('2027-06')
  })

  it('supports calendar-year FYs', () => {
    expect(fyOf('2026-07-01', 1)).toBe(2026)
    expect(fyMonths(2026, 1)).toHaveLength(12)
    expect(fyMonths(2026, 1)[0]).toBe('2026-01')
  })
})

describe('occurrences', () => {
  it('counts fortnightly payments per month, including 3-payment months (spreadsheet SEQUENCE logic)', () => {
    const rent = { frequency: 'fortnightly' as const, startDate: '2025-10-01' }
    expect(occurrences(rent, '2025-10-01', '2025-10-31')).toEqual(['2025-10-01', '2025-10-15', '2025-10-29'])
    expect(countInMonth(rent, '2025-11')).toBe(2)
    expect(countInMonth(rent, '2026-04')).toBe(3)
    expect(countInMonth(rent, '2025-09')).toBe(0)
  })

  it('clamps monthly schedules to month end without drifting', () => {
    const s = { frequency: 'monthly' as const, startDate: '2026-01-31' }
    expect(occurrences(s, '2026-01-01', '2026-05-31')).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
    ])
  })

  it('handles annual, quarterly, once and end dates', () => {
    expect(occurrences({ frequency: 'annually', startDate: '2024-02-29' }, '2025-01-01', '2025-12-31')).toEqual([
      '2025-02-28',
    ])
    expect(occurrences({ frequency: 'quarterly', startDate: '2026-07-20' }, '2026-07-01', '2027-06-30')).toHaveLength(4)
    expect(occurrences({ frequency: 'once', startDate: '2026-03-01' }, '2026-04-01', '2026-04-30')).toEqual([])
    expect(
      occurrences({ frequency: 'weekly', startDate: '2026-07-01', endDate: '2026-07-15' }, '2026-07-01', '2026-07-31'),
    ).toEqual(['2026-07-01', '2026-07-08', '2026-07-15'])
  })

  it('finds the next occurrence on or after a date', () => {
    expect(nextOccurrence({ frequency: 'fortnightly', startDate: '2026-07-02' }, '2026-07-03')).toBe('2026-07-16')
  })
})

describe('amountInMonth', () => {
  it('multiplies by occurrences and lets overrides win', () => {
    const line = {
      amount: 500_00,
      schedule: { frequency: 'fortnightly' as const, startDate: '2025-10-01' },
      overrides: { '2025-11': 123_45 },
    }
    expect(amountInMonth(line, '2025-10')).toBe(1_500_00)
    expect(amountInMonth(line, '2025-11')).toBe(123_45)
  })
})
