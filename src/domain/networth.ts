import { accountMoney, CASH_KINDS, INVESTMENT_KINDS, isLiability } from './accounts'
import { monthEnd, monthOf } from './dates'
import { loanStatus, offsetBalance } from './mortgage'
import type { Cents, HouseholdDoc, ISODate, Snapshot, SnapshotsDoc, Transaction, YearMonth } from './schema'
import { SCHEMA_VERSION } from './schema'

/** Balances of every account and loan as at `date` (estimated from snapshots + recorded flows). */
export function takeSnapshot(household: HouseholdDoc, transactions: Transaction[], date: ISODate, now: string): Snapshot {
  const accounts: Record<string, Cents> = {}
  for (const a of household.accounts.filter((x) => !x.archived)) accounts[a.id] = accountMoney(a, household, transactions, date)
  const loans: Record<string, Cents> = {}
  for (const l of household.loans.filter((x) => !x.archived)) {
    const offset = offsetBalance(l, household, transactions, date)
    loans[l.id] = loanStatus(l, offset, 0, date).estimatedBalance
  }
  return { recordedAt: now, accounts, loans }
}

const RERECORD_DAYS = 7

/** Records this month's snapshot if missing or more than a week old (so each month ends up close to month-end). */
export function shouldRecord(doc: SnapshotsDoc | null, today: ISODate): boolean {
  const current = doc?.months[monthOf(today)]
  if (!current) return true
  const age = (Date.parse(today) - Date.parse(current.recordedAt.slice(0, 10))) / 86_400_000
  return age >= RERECORD_DAYS
}

export function withSnapshot(doc: SnapshotsDoc | null, month: YearMonth, snap: Snapshot): SnapshotsDoc {
  return { schemaVersion: SCHEMA_VERSION, months: { ...(doc?.months ?? {}), [month]: snap } }
}

export interface NetWorthPoint {
  month: YearMonth
  cash: Cents
  investments: Cents
  credit: Cents
  /** Property values of the loans in the snapshot (from the loan settings). */
  property: Cents
  mortgage: Cents
  net: Cents
}

export function netWorthOf(snap: Snapshot, household: HouseholdDoc, month: YearMonth): NetWorthPoint {
  let cash = 0
  let investments = 0
  let credit = 0
  for (const [id, v] of Object.entries(snap.accounts)) {
    const a = household.accounts.find((x) => x.id === id)
    if (!a) continue
    if (isLiability(a)) credit += Math.max(0, -v)
    else if (INVESTMENT_KINDS.includes(a.kind)) investments += v
    else if (CASH_KINDS.includes(a.kind)) cash += v
  }
  const mortgage = Object.values(snap.loans).reduce((s, v) => s + v, 0)
  const property = Object.keys(snap.loans).reduce((s, id) => s + (household.loans.find((l) => l.id === id)?.propertyValue ?? 0), 0)
  return { month, cash, investments, credit, property, mortgage, net: cash + investments + property - credit - mortgage }
}

export function netWorthSeries(doc: SnapshotsDoc | null, household: HouseholdDoc): NetWorthPoint[] {
  return Object.entries(doc?.months ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, snap]) => netWorthOf(snap, household, month))
}

/** Month-end snapshots for past months (used to seed demo data). */
export function backfillSnapshots(household: HouseholdDoc, transactions: Transaction[], months: YearMonth[], today: ISODate): SnapshotsDoc {
  let doc: SnapshotsDoc | null = null
  for (const m of months) {
    const date = monthEnd(m) < today ? monthEnd(m) : today
    doc = withSnapshot(doc, m, takeSnapshot(household, transactions, date, `${date}T23:59:00.000Z`))
  }
  return doc ?? { schemaVersion: SCHEMA_VERSION, months: {} }
}
