import type { Account, Bucket, Cents, HouseholdDoc, ISODate, Transaction } from './schema'

export const CASH_KINDS: Account['kind'][] = ['everyday', 'savings', 'offset', 'cash']
export const INVESTMENT_KINDS: Account['kind'][] = ['investment', 'managed-fund', 'shares']
export const isLiability = (a: Account) => a.kind === 'credit'

/** Where a transaction's money ends up for savings/transfers (explicit destination, else the goal's account). */
export function destinationOf(t: Transaction, household: HouseholdDoc): string | undefined {
  if (t.toAccountId) return t.toAccountId
  if (t.type === 'savings' && t.bucketId) return household.buckets.find((b) => b.id === t.bucketId)?.accountId
  return undefined
}

/** Signed money effect of a transaction on an account (credit cards: spending makes it more negative). */
export function flowFor(accountId: string, t: Transaction, household: HouseholdDoc): Cents {
  let flow = 0
  if (t.type === 'income' && t.accountId === accountId) flow += t.amount
  if (t.type === 'expense' && t.accountId === accountId) flow -= t.amount
  if (t.type === 'savings' || t.type === 'transfer') {
    if (t.accountId === accountId) flow -= t.amount
    if (destinationOf(t, household) === accountId) flow += t.amount
  }
  return flow
}

/**
 * Estimated money in an account today: the last balance snapshot plus every flow dated after it.
 * Credit cards are negative (amount owed). Without a snapshot, goals' opening balances are the starting point.
 */
export function accountMoney(account: Account, household: HouseholdDoc, transactions: Transaction[], today: ISODate): Cents {
  const since = account.balanceAsOf ?? '0000-01-01'
  const goalsHere = household.buckets.filter((b) => b.accountId === account.id)
  const base =
    account.balance !== undefined
      ? isLiability(account)
        ? -account.balance
        : account.balance
      : goalsHere.reduce((s, g) => s + g.openingBalance, 0)
  let money = base
  for (const t of transactions) if (t.date > since && t.date <= today) money += flowFor(account.id, t, household)
  return money
}

export function goalBalance(bucket: Bucket, transactions: Transaction[]): Cents {
  return bucket.openingBalance + transactions.filter((t) => t.type === 'savings' && t.bucketId === bucket.id).reduce((s, t) => s + t.amount, 0)
}

export interface AccountsSummary {
  balances: Map<string, Cents>
  cash: Cents
  investments: Cents
  creditOwed: Cents
  goalsSaved: Cents
}

/** Balances for every account; totals only over the `visible` accounts and goals (default: all). */
export function summariseAccounts(
  household: HouseholdDoc,
  actuals: Transaction[],
  allActuals: Transaction[],
  today: ISODate,
  visible: { account?: (a: Account) => boolean; goal?: (g: Bucket) => boolean } = {},
  precomputed?: { balances: Map<string, Cents>; goals: Map<string, Cents> },
): AccountsSummary {
  const balances = new Map<string, Cents>()
  let cash = 0
  let investments = 0
  let creditOwed = 0
  for (const a of household.accounts.filter((x) => !x.archived)) {
    const money = precomputed?.balances.get(a.id) ?? accountMoney(a, household, allActuals, today)
    balances.set(a.id, money)
    if (visible.account && !visible.account(a)) continue
    if (CASH_KINDS.includes(a.kind)) cash += money
    else if (INVESTMENT_KINDS.includes(a.kind)) investments += money
    else if (isLiability(a) && money < 0) creditOwed -= money
  }
  const goalsSaved = household.buckets
    .filter((b) => !b.archived && b.kind !== 'spending' && (!visible.goal || visible.goal(b)))
    .reduce((s, b) => s + (precomputed?.goals.get(b.id) ?? goalBalance(b, actuals)), 0)
  return { balances, cash, investments, creditOwed, goalsSaved }
}
