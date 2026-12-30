import { jointBalances, settleUp } from './balances'
import { addDays, fyMonths, fyOf, fyRange, monthEnd, monthOf, monthStart, todayISO } from './dates'
import { createHousehold } from './defaults'
import { buildSplitContext } from './projections'
import { occurrences } from './recurrence'
import { freezeOwnership } from './splits'
import { newId, stamp } from './records'
import type {
  Allocation,
  Frequency,
  HouseholdDoc,
  IncomeSource,
  LedgerDoc,
  Ownership,
  PlanDoc,
  RecurringItem,
  Transaction,
  YearMonth,
} from './schema'
import { SCHEMA_VERSION } from './schema'

/** Deterministic PRNG so the demo looks the same on every load. */
function mulberry32(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface DemoData {
  household: HouseholdDoc
  plan: PlanDoc
  ledgers: Record<YearMonth, LedgerDoc>
  /** Person id that the demo user is logged in as. */
  meId: string
}

const SYSTEM = 'system'

/** Fictional two-person household with a plan for the current FY and actuals up to today. */
export function buildDemoData(today = todayISO()): DemoData {
  const rng = mulberry32(42)
  const ALEX = 'p-alex'
  const SAM = 'p-sam'
  const household = createHousehold('Alex & Sam', [
    { id: ALEX, name: 'Alex' },
    { id: SAM, name: 'Sam' },
  ])
  const fyStart = household.settings.fyStartMonth
  const fy = fyOf(today, fyStart)
  const { start } = fyRange(fy, fyStart)

  const joint: Ownership = { type: 'joint', split: { method: 'household-default' } }
  const mine = (personId: string): Ownership => ({ type: 'personal', personId })
  const sched = (frequency: Frequency, startDate: string) => ({ frequency, startDate })

  const incomes: IncomeSource[] = [
    stamp<IncomeSource>(
      {
        id: 'inc-alex',
        personId: ALEX,
        name: 'Salary',
        netAmount: 2_850_00,
        schedule: sched('fortnightly', addDays(start, 2)),
        categoryId: 'cat-salary',
        accountId: `a-everyday-${ALEX}`,
      },
      SYSTEM,
    ),
    stamp<IncomeSource>(
      {
        id: 'inc-sam',
        personId: SAM,
        name: 'Salary',
        netAmount: 5_600_00,
        schedule: sched('monthly', addDays(start, 14)),
        categoryId: 'cat-salary',
        accountId: `a-everyday-${SAM}`,
      },
      SYSTEM,
    ),
  ]

  const r = (
    id: string,
    name: string,
    categoryId: string,
    amount: number,
    frequency: Frequency,
    startDate: string,
    ownership: Ownership,
    accountId = ownership.type === 'joint' ? 'a-joint' : `a-everyday-${ownership.personId}`,
  ) =>
    stamp<RecurringItem>(
      { id, name, categoryId: `cat-${categoryId}`, amount, schedule: sched(frequency, startDate), ownership, accountId },
      SYSTEM,
    )

  const recurring: RecurringItem[] = [
    r('rec-rent', 'Rent', 'rent', 1_150_00, 'fortnightly', addDays(start, 0), joint),
    r('rec-groceries', 'Groceries', 'groceries', 220_00, 'weekly', addDays(start, 4), joint),
    r('rec-power', 'Electricity', 'electricity', 390_00, 'quarterly', addDays(start, 20), joint),
    r('rec-internet', 'Internet', 'internet', 85_00, 'monthly', addDays(start, 20), joint),
    r('rec-streaming', 'Streaming', 'subscriptions', 26_00, 'monthly', addDays(start, 14), joint),
    r('rec-health', 'Health insurance', 'health-insurance', 240_00, 'monthly', addDays(start, 17), joint),
    r('rec-phone-a', 'Phone', 'phone', 35_00, 'monthly', addDays(start, 1), mine(ALEX)),
    r('rec-phone-s', 'Phone', 'phone', 45_00, 'monthly', addDays(start, 1), mine(SAM)),
    r('rec-gym', 'Gym', 'fitness', 75_00, 'monthly', addDays(start, 5), mine(ALEX)),
    r('rec-commute', 'Commute card', 'commute', 110_00, 'monthly', addDays(start, 0), mine(ALEX)),
    r('rec-fuel', 'Fuel', 'fuel', 65_00, 'weekly', addDays(start, 2), mine(SAM)),
    r('rec-car-ins', 'Car insurance', 'car-insurance', 1_320_00, 'annually', `${fy}-03-10`, mine(SAM)),
    r('rec-rego', 'Car rego', 'car-rego', 880_00, 'annually', `${fy}-05-20`, mine(SAM)),
  ]

  const a = (id: string, bucketId: string, amount: number, ownership: Ownership) =>
    stamp<Allocation>({ id, bucketId, amount, schedule: sched('monthly', addDays(start, 19)), ownership }, SYSTEM)

  const allocations: Allocation[] = [
    a('al-emergency', 'b-emergency', 400_00, joint),
    a('al-home', 'b-home', 1_500_00, joint),
    a('al-travel', 'b-travel', 300_00, joint),
    a('al-inv-a', 'b-investments', 800_00, mine(ALEX)),
    a('al-inv-s', 'b-investments', 500_00, mine(SAM)),
    a('al-spend-a', `b-spend-${ALEX}`, 600_00, mine(ALEX)),
    a('al-spend-s', `b-spend-${SAM}`, 600_00, mine(SAM)),
  ]

  const plan: PlanDoc = { schemaVersion: SCHEMA_VERSION, fy, incomes, recurring, allocations }

  // ---- Actuals up to today ----
  const variance: Record<string, number> = {
    'cat-groceries': 0.18,
    'cat-fuel': 0.25,
    'cat-electricity': 0.12,
  }
  const vary = (amount: number, pct = 0) => Math.max(100, Math.round(amount * (1 + (rng() - 0.5) * 2 * pct)))
  const pick = <T,>(xs: T[]) => xs[Math.floor(rng() * xs.length)]
  const txns: Transaction[] = []
  const splitCtx = buildSplitContext(household, plan, fy)
  const tx = (t: Omit<Transaction, 'id' | 'createdAt' | 'createdBy' | 'updatedAt' | 'updatedBy'>) =>
    txns.push(stamp<Transaction>({ id: newId(), ...t, ownership: freezeOwnership(t.ownership, splitCtx) }, t.paidBy))

  const months = fyMonths(fy, fyStart).filter((m) => monthStart(m) <= today)

  for (const month of months) {
    const from = monthStart(month)
    const to = monthEnd(month) < today ? monthEnd(month) : today

    for (const inc of incomes)
      for (const date of occurrences(inc.schedule, from, to))
        tx({
          date,
          type: 'income',
          amount: inc.netAmount,
          description: `${inc.name}`,
          categoryId: inc.categoryId,
          accountId: inc.accountId,
          paidBy: inc.personId,
          ownership: mine(inc.personId),
        })

    for (const item of recurring)
      occurrences(item.schedule, from, to).forEach((date, i) =>
        tx({
          date,
          type: 'expense',
          amount: vary(item.amount, variance[item.categoryId]),
          description: item.name,
          categoryId: item.categoryId,
          accountId: item.accountId,
          paidBy: item.ownership.type === 'personal' ? item.ownership.personId : i % 2 === 0 ? ALEX : SAM,
          ownership: item.ownership,
          recurringId: item.id,
        }),
      )

    for (const alloc of allocations.filter((x) => !x.bucketId.startsWith('b-spend')))
      for (const date of occurrences(alloc.schedule, from, to))
        tx({
          date,
          type: 'savings',
          amount: rng() < 0.15 ? Math.round(alloc.amount * 0.5) : alloc.amount,
          description: 'Savings transfer',
          bucketId: alloc.bucketId,
          paidBy: alloc.ownership.type === 'personal' ? alloc.ownership.personId : pick([ALEX, SAM]),
          ownership: alloc.ownership,
        })

    const day = () => {
      const max = Number(to.slice(8, 10))
      return `${month}-${String(1 + Math.floor(rng() * max)).padStart(2, '0')}`
    }
    const discretionary: Array<[string, string, number, number, boolean]> = [
      // category, description, min $, max $, joint?
      ['eating-out', 'Dinner out', 45, 140, true],
      ['eating-out', 'Lunch', 15, 30, false],
      ['entertainment', 'Movies', 30, 60, true],
      ['clothing', 'Clothes', 40, 180, false],
      ['rideshare', 'Uber', 15, 45, false],
      ['gifts', 'Gift', 30, 90, false],
    ]
    const count = 6 + Math.floor(rng() * 6)
    for (let i = 0; i < count; i++) {
      const [cat, description, min, max, canBeJoint] = pick(discretionary)
      const isJoint = canBeJoint && rng() < 0.7
      const payer = pick([ALEX, SAM])
      tx({
        date: day(),
        type: 'expense',
        amount: Math.round((min + rng() * (max - min)) * 100),
        description,
        categoryId: `cat-${cat}`,
        paidBy: payer,
        ownership: isJoint ? joint : mine(payer),
      })
    }
  }

  // One settle-up two months ago so the Shared page has history.
  const settlements: Record<YearMonth, LedgerDoc['settlements']> = {}
  if (months.length >= 3) {
    const settleMonth = months[months.length - 3]
    const date = `${settleMonth}-28`
    const [settle] = settleUp(jointBalances(txns.filter((t) => t.date <= date), [], splitCtx))
    if (settle) {
      settlements[settleMonth] = [stamp({ id: newId(), date, ...settle, note: 'Monthly settle-up' }, settle.from)]
    }
  }

  const ledgers: Record<YearMonth, LedgerDoc> = {}
  for (const month of months) {
    ledgers[month] = {
      schemaVersion: SCHEMA_VERSION,
      month,
      transactions: txns.filter((t) => monthOf(t.date) === month).sort((x, y) => x.date.localeCompare(y.date)),
      settlements: settlements[month] ?? [],
    }
  }

  household.people[0].slotId = 'demo'
  return { household, plan, ledgers, meId: ALEX }
}
