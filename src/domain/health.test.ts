import { describe, expect, it } from 'vitest'
import { buildDemoData } from './demo'
import { createHousehold, createPlan } from './defaults'
import { checkHealth } from './health'
import { stamp } from './records'
import type { PlanDoc, RecurringItem } from './schema'

const household = createHousehold('T', [{ id: 'a', name: 'A' }])
const bill = (id: string, extra: Partial<RecurringItem> = {}) =>
  stamp<RecurringItem>(
    {
      id,
      name: 'Internet',
      categoryId: 'cat-internet',
      amount: 85_00,
      schedule: { frequency: 'monthly', startDate: '2026-07-20' },
      ownership: { type: 'joint', split: { method: 'household-default' } },
      ...extra,
    },
    'a',
    `2026-07-0${id.length}T00:00:00Z`,
  )
const plans = (recurring: RecurringItem[]): Record<number, PlanDoc> => ({ 2027: { ...createPlan(2027), recurring } })
const areas = (p: Record<number, PlanDoc>) => checkHealth(household, p, {}, '2027-01-01').map((i) => i.area)

describe('data health', () => {
  it('flags the same item added twice, but not the parts of one series or loan repayments', () => {
    const issues = checkHealth(household, plans([bill('x'), bill('xx', { name: 'NBN' })]), {}, '2027-01-01')
    expect(issues.map((i) => i.area)).toEqual(['Duplicates'])
    expect(issues[0].fix?.action).toEqual({ type: 'remove-series', fy: 2027, kind: 'recurring', itemId: 'xx' })

    const chain = [bill('x', { schedule: { frequency: 'monthly', startDate: '2026-07-20', endDate: '2026-10-19' } }), bill('xx', { copiedFrom: 'x', schedule: { frequency: 'monthly', startDate: '2026-10-20' } })]
    expect(areas(plans(chain))).toEqual([])
    expect(areas(plans([bill('x', { loanId: 'gone' }), bill('xx', { loanId: 'gone' })]))).toEqual([])
  })

  it('finds edits left on dates no longer in the schedule, and links to things that were deleted', () => {
    const moved = bill('x', { schedule: { frequency: 'monthly', startDate: '2026-07-25' }, exceptions: { '2026-08-20': { date: '2026-08-21' } } })
    const [issue] = checkHealth(household, plans([moved]), {}, '2027-01-01')
    expect(issue.area).toBe('Edits on removed dates')
    expect(issue.fix?.action).toEqual({ type: 'remove-exceptions', fy: 2027, kind: 'recurring', itemId: 'x', dates: ['2026-08-20'] })
    expect(issue.detail).toMatch(/still adds a payment/)

    expect(areas(plans([bill('x', { categoryId: 'cat-deleted' })]))).toEqual(['Missing links'])
  })

  it('finds nothing wrong in the demo data', () => {
    const demo = buildDemoData('2026-12-30')
    expect(checkHealth(demo.household, { [demo.plan.fy]: demo.plan }, demo.ledgers, '2026-12-30')).toEqual([])
  })
})
