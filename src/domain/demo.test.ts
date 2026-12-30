import { describe, expect, it } from 'vitest'
import { buildDemoData } from './demo'
import { householdDocSchema, ledgerDocSchema, planDocSchema } from './schema'

describe('demo data', () => {
  it('is valid against the document schemas and has actuals up to today', () => {
    const demo = buildDemoData('2026-12-30')
    expect(() => householdDocSchema.parse(demo.household)).not.toThrow()
    expect(planDocSchema.parse(demo.plan).fy).toBe(2027)
    const months = Object.keys(demo.ledgers)
    expect(months).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'])
    for (const ledger of Object.values(demo.ledgers)) expect(() => ledgerDocSchema.parse(ledger)).not.toThrow()
    expect(demo.ledgers['2026-12'].transactions.every((t) => t.date <= '2026-12-30')).toBe(true)
  })
})
