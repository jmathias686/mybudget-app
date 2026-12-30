import type { Bucket, Category, HouseholdDoc, Ownership, PlanDoc } from './schema'
import { SCHEMA_VERSION } from './schema'

export const PERSON_COLOURS = ['#3b82f6', '#f97316', '#a855f7', '#ec4899']
export const JOINT_COLOUR = '#14b8a6'

export const CATEGORY_GROUPS = ['Housing', 'Travel', 'Lifestyle', 'Utilities & Debt', 'Other', 'Income'] as const

export const GROUP_COLOURS: Record<string, string> = {
  Housing: '#6366f1',
  Travel: '#0ea5e9',
  Lifestyle: '#f59e0b',
  'Utilities & Debt': '#ef4444',
  Other: '#64748b',
  Income: '#22c55e',
}

const PALETTE = [
  '#6366f1',
  '#0ea5e9',
  '#f59e0b',
  '#ef4444',
  '#10b981',
  '#8b5cf6',
  '#ec4899',
  '#14b8a6',
  '#f97316',
  '#84cc16',
  '#06b6d4',
  '#a855f7',
]

/** Seed categories – mirrors the groups used in the FY27 spreadsheet. */
const SEED_CATEGORIES: Array<[string, string, string, Category['kind']]> = [
  ['rent', 'Rent / mortgage', 'Housing', 'expense'],
  ['home', 'Home & maintenance', 'Housing', 'expense'],
  ['commute', 'Regular commutes', 'Travel', 'expense'],
  ['rideshare', 'Rideshare & taxis', 'Travel', 'expense'],
  ['fuel', 'Fuel', 'Travel', 'expense'],
  ['car-maintenance', 'Car maintenance', 'Travel', 'expense'],
  ['car-insurance', 'Car insurance', 'Travel', 'expense'],
  ['ctp', 'CTP', 'Travel', 'expense'],
  ['car-rego', 'Car rego', 'Travel', 'expense'],
  ['subscriptions', 'Subscriptions', 'Lifestyle', 'expense'],
  ['fitness', 'Fitness & sport', 'Lifestyle', 'expense'],
  ['entertainment', 'Entertainment', 'Lifestyle', 'expense'],
  ['groceries', 'Groceries', 'Lifestyle', 'expense'],
  ['eating-out', 'Eating out', 'Lifestyle', 'expense'],
  ['clothing', 'Clothing', 'Lifestyle', 'expense'],
  ['phone', 'Phone', 'Utilities & Debt', 'expense'],
  ['internet', 'Internet', 'Utilities & Debt', 'expense'],
  ['electricity', 'Electricity', 'Utilities & Debt', 'expense'],
  ['water', 'Water', 'Utilities & Debt', 'expense'],
  ['health-insurance', 'Health insurance', 'Utilities & Debt', 'expense'],
  ['student-loan', 'Student loan (voluntary)', 'Utilities & Debt', 'expense'],
  ['large', 'Large expenses', 'Other', 'expense'],
  ['investment-fees', 'Investment fees', 'Other', 'expense'],
  ['gifts', 'Gifts', 'Other', 'expense'],
  ['misc', 'Miscellaneous', 'Other', 'expense'],
  ['salary', 'Salary', 'Income', 'income'],
  ['bonus', 'Bonus', 'Income', 'income'],
  ['interest', 'Interest & dividends', 'Income', 'income'],
  ['other-income', 'Other income', 'Income', 'income'],
]

export interface NewPerson {
  id: string
  name: string
  slotId?: string
}

export function createHousehold(name: string, people: NewPerson[]): HouseholdDoc {
  const joint: Ownership = { type: 'joint', split: { method: 'household-default' } }
  const buckets: Bucket[] = [
    { id: 'b-emergency', name: 'Emergency fund', kind: 'savings', colour: '#10b981' },
    { id: 'b-home', name: 'Home & property', kind: 'savings', colour: '#6366f1' },
    { id: 'b-travel', name: 'Travel', kind: 'savings', colour: '#0ea5e9' },
    { id: 'b-investments', name: 'Investments', kind: 'investment', colour: '#8b5cf6' },
  ].map((b) => ({ ...b, ownership: joint, openingBalance: 0, archived: false }) as Bucket)

  people.forEach((p, i) =>
    buckets.push({
      id: `b-spend-${p.id}`,
      name: `Spendable – ${p.name}`,
      kind: 'spending',
      ownership: { type: 'personal', personId: p.id },
      openingBalance: 0,
      colour: PERSON_COLOURS[i % PERSON_COLOURS.length],
      archived: false,
    }),
  )

  return {
    schemaVersion: SCHEMA_VERSION,
    settings: {
      name,
      currency: 'AUD',
      locale: 'en-AU',
      fyStartMonth: 7,
      defaultSplit: { method: 'equal' },
      housingTargetPct: 30,
      autoLockMinutes: 15,
    },
    people: people.map((p, i) => ({ ...p, colour: PERSON_COLOURS[i % PERSON_COLOURS.length] })),
    accounts: [
      ...people.map((p) => ({
        id: `a-everyday-${p.id}`,
        name: `Everyday – ${p.name}`,
        kind: 'everyday' as const,
        ownership: { type: 'personal' as const, personId: p.id },
        archived: false,
      })),
      { id: 'a-joint', name: 'Joint account', kind: 'everyday', ownership: { type: 'joint' }, archived: false },
    ],
    categories: SEED_CATEGORIES.map(([id, catName, group, kind], i) => ({
      id: `cat-${id}`,
      name: catName,
      group,
      kind,
      colour: PALETTE[i % PALETTE.length],
      archived: false,
    })),
    buckets,
    loans: [],
  }
}

export function createPlan(fy: number): PlanDoc {
  return { schemaVersion: SCHEMA_VERSION, fy, incomes: [], recurring: [], allocations: [] }
}
