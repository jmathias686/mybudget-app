import { jointBalances, settleUp } from './balances'
import { addDays, fyMonths, fyOf, fyRange, monthEnd, monthOf, monthStart, todayISO } from './dates'
import { createHousehold } from './defaults'
import { buildSplitContext } from './projections'
import { occurrences } from './recurrence'
import { backfillSnapshots } from './networth'
import { scheduledEntries, splitSeriesAt } from './scheduled'
import { freezeOwnership } from './splits'
import { newId, nowISO, stamp } from './records'
import type {
  SnapshotsDoc,
  TransferSeries,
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
import { JOINT_PAYER, SCHEMA_VERSION } from './schema'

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
  snapshots: SnapshotsDoc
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
    paidBy?: string,
    accountId = ownership.type === 'joint' ? 'a-joint' : `a-everyday-${ownership.personId}`,
  ) =>
    stamp<RecurringItem>(
      { id, name, categoryId: `cat-${categoryId}`, amount, schedule: sched(frequency, startDate), ownership, paidBy, accountId },
      SYSTEM,
    )

  const frozenEqual: Ownership = { type: 'joint', split: { method: 'weights', weights: { [ALEX]: 50, [SAM]: 50 } } }
  const recurring: RecurringItem[] = [
    r('rec-rent', 'Home loan repayment', 'mortgage', 1_950_00, 'fortnightly', addDays(start, 0), frozenEqual, ALEX, 'a-offset'),
    r('rec-groceries', 'Groceries', 'groceries', 220_00, 'weekly', addDays(start, 4), joint),
    r('rec-power', 'Electricity', 'electricity', 390_00, 'quarterly', addDays(start, 20), joint),
    r('rec-internet', 'Internet', 'internet', 85_00, 'monthly', addDays(start, 20), joint),
    r('rec-streaming', 'Streaming', 'subscriptions', 26_00, 'monthly', addDays(start, 14), joint),
    r('rec-health', 'Health insurance', 'health-insurance', 240_00, 'monthly', addDays(start, 17), joint),
    r('rec-phone-a', 'Phone', 'phone', 35_00, 'monthly', addDays(start, 1), mine(ALEX)),
    r('rec-phone-s', 'Phone', 'phone', 45_00, 'monthly', addDays(start, 1), mine(SAM)),
    r('rec-gym', 'Gym', 'fitness', 75_00, 'monthly', addDays(start, 5), mine(ALEX)),
    r('rec-commute', 'Commute card', 'commute', 110_00, 'monthly', addDays(start, 0), mine(ALEX)),
    r('rec-fuel', 'Fuel', 'car', 65_00, 'weekly', addDays(start, 2), mine(SAM)),
    r('rec-car-ins', 'Car insurance', 'car', 1_320_00, 'annually', `${fy}-03-10`, mine(SAM)),
    r('rec-rego', 'Car rego', 'car', 880_00, 'annually', `${fy}-05-20`, mine(SAM)),
  ]

  const a = (id: string, bucketId: string, amount: number, ownership: Ownership) =>
    stamp<Allocation>(
      {
        id,
        bucketId,
        amount,
        schedule: sched('monthly', addDays(start, 19)),
        ownership,
        paidBy: ownership.type === 'personal' ? ownership.personId : JOINT_PAYER,
        accountId: ownership.type === 'personal' ? `a-everyday-${ownership.personId}` : 'a-joint',
      },
      SYSTEM,
    )

  const allocations: Allocation[] = [
    a('al-emergency', 'b-emergency', 400_00, joint),
    a('al-home', 'b-home', 1_500_00, joint),
    a('al-travel', 'b-travel', 300_00, joint),
    a('al-inv-a', 'b-investments', 800_00, mine(ALEX)),
    a('al-inv-s', 'b-investments', 500_00, mine(SAM)),
    a('al-spend-a', `b-spend-${ALEX}`, 600_00, mine(ALEX)),
    a('al-spend-s', `b-spend-${SAM}`, 600_00, mine(SAM)),
  ]

  const transfers: TransferSeries[] = [
    stamp<TransferSeries>(
      {
        id: 'tr-fund',
        name: 'Monthly investment',
        amount: 500_00,
        schedule: sched('monthly', addDays(start, 24)),
        fromAccountId: 'a-joint',
        toAccountId: 'a-fund',
        paidBy: JOINT_PAYER,
      },
      SYSTEM,
    ),
    stamp<TransferSeries>(
      { id: 'tr-joint-a', name: 'Alex → joint account', amount: 1_600_00, schedule: sched('fortnightly', addDays(start, 2)), fromAccountId: `a-everyday-${ALEX}`, toAccountId: 'a-joint', paidBy: ALEX },
      SYSTEM,
    ),
    stamp<TransferSeries>(
      { id: 'tr-joint-s', name: 'Sam → joint account', amount: 3_200_00, schedule: sched('monthly', addDays(start, 14)), fromAccountId: `a-everyday-${SAM}`, toAccountId: 'a-joint', paidBy: SAM },
      SYSTEM,
    ),
    stamp<TransferSeries>(
      {
        id: 'tr-offset',
        name: 'Sweep pay to offset',
        amount: 1_000_00,
        schedule: sched('fortnightly', addDays(start, 3)),
        fromAccountId: `a-everyday-${ALEX}`,
        toAccountId: 'a-offset',
        paidBy: ALEX,
      },
      SYSTEM,
    ),
  ]
  const categoryBudgets = { 'cat-groceries': 1_000_00, 'cat-eating-out': 350_00, 'cat-entertainment': 120_00, 'cat-clothing': 150_00, 'cat-gifts': 80_00 }
  let plan: PlanDoc = { schemaVersion: SCHEMA_VERSION, fy, incomes, recurring, allocations, transfers, categoryBudgets }

  // A few Outlook-style exceptions: a bigger power bill, a skipped grocery shop, a half savings month.
  const months = fyMonths(fy, fyStart).filter((m) => monthStart(m) <= today)
  const firstOf = (item: { schedule: RecurringItem['schedule'] }, month: YearMonth | undefined) =>
    month ? occurrences(item.schedule, monthStart(month), monthEnd(month))[0] : undefined
  const power = recurring.find((x) => x.id === 'rec-power')!
  power.estimate = true
  const groceries = recurring.find((x) => x.id === 'rec-groceries')!
  const powerDate = firstOf(power, months[0])
  if (powerDate) power.exceptions = { [powerDate]: { amount: 436_20, note: 'Winter bill' } }
  const skipDate = firstOf(groceries, months[1])
  if (skipDate) groceries.exceptions = { [skipDate]: { skip: true, note: 'Away for the weekend' } }
  const travel = allocations.find((x) => x.id === 'al-travel')!
  const halfDate = firstOf(travel, months[2])
  if (halfDate) travel.exceptions = { [halfDate]: { amount: 150_00 } }
  // Internet price rise part-way through the year (shows as a price change on the Recurring tab).
  const internetRise = firstOf(recurring.find((x) => x.id === 'rec-internet')!, months[3])
  if (internetRise)
    plan = splitSeriesAt(plan, 'recurring', 'rec-internet', internetRise, { amount: 89_00 }, 'rec-internet-2', { actor: SYSTEM, now: nowISO() })

  // ---- One-off actuals up to today (regular items are assumed from the plan) ----
  const pick = <T,>(xs: T[]) => xs[Math.floor(rng() * xs.length)]
  const txns: Transaction[] = []
  const splitCtx = buildSplitContext(household, plan, fy)
  const tx = (t: Omit<Transaction, 'id' | 'createdAt' | 'createdBy' | 'updatedAt' | 'updatedBy'>) =>
    txns.push(stamp<Transaction>({ id: newId(), ...t, ownership: freezeOwnership(t.ownership, splitCtx) }, t.paidBy))

  for (const month of months) {
    const to = monthEnd(month) < today ? monthEnd(month) : today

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
    const assumed = scheduledEntries(plan, household, start, date).map((e) => e.tx)
    const [settle] = settleUp(jointBalances([...txns, ...assumed].filter((t) => t.date <= date), [], splitCtx))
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

  // Accounts & cards per person, an offset account, and a mortgage using it.
  household.accounts = household.accounts.map((acc) => ({ ...acc, balance: acc.id === 'a-joint' ? 2_500_00 : 4_000_00, balanceAsOf: start }))
  household.accounts.push(
    { id: 'a-cc-sam', name: 'Amex – Sam', kind: 'credit', ownership: { type: 'personal', personId: SAM }, balance: 640_00, balanceAsOf: addDays(start, 150), archived: false },
    { id: 'a-cc-alex', name: 'Credit card – Alex', kind: 'credit', ownership: { type: 'personal', personId: ALEX }, archived: false },
    { id: 'a-savings-sam', name: 'High-interest savings – Sam', kind: 'savings', ownership: { type: 'personal', personId: SAM }, balance: 8_400_00, balanceAsOf: start, archived: false },
    { id: 'a-offset', name: 'Home loan offset', kind: 'offset', ownership: { type: 'joint' }, balance: 38_500_00, balanceAsOf: start, archived: false },
    { id: 'a-fund', name: 'Managed fund', institution: 'Demo Funds', kind: 'managed-fund', ownership: { type: 'joint' }, balance: 12_000_00, balanceAsOf: start, archived: false },
  )
  household.buckets = household.buckets.map((bk) =>
    bk.id === 'b-emergency' || bk.id === 'b-home' ? { ...bk, accountId: 'a-offset' } : bk,
  )
  household.loans = [
    {
      id: 'loan-home',
      name: 'Home loan',
      lender: 'Demo Bank',
      ownership: { type: 'joint' },
      balance: 620_000_00,
      balanceAsOf: start,
      annualRatePct: 6.09,
      repaymentType: 'principal-and-interest',
      repayment: 1_950_00,
      repaymentFrequency: 'fortnightly',
      termEndDate: `${fy + 27}-06-30`,
      propertyValue: 900_000_00,
      offsetAccountIds: ['a-offset'],
      repaymentSeriesId: 'rec-rent',
      repaymentStartDate: start,
      accountId: 'a-offset',
      paidBy: ALEX,
      categoryId: 'cat-mortgage',
      countRepayments: true,
      archived: false,
    },
  ]

  household.people[0].slotId = 'demo'
  const assumedAll = scheduledEntries(plan, household, start, today).map((e) => e.tx)
  const snapshots = backfillSnapshots(household, [...txns, ...assumedAll], months, today)
  return { household, plan, ledgers, snapshots, meId: ALEX }
}
