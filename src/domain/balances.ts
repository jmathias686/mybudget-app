import { JOINT_PAYER, type Cents, type Settlement, type Transaction } from './schema'
import { splitAmount, type SplitContext } from './splits'

/**
 * Net position of each person across shared money. Positive = is owed money, negative = owes.
 * Any transaction where the payer differs from the owner(s) creates a balance (joint costs, or paying for your partner).
 */
export function jointBalances(
  transactions: Transaction[],
  settlements: Settlement[],
  ctx: SplitContext,
): Record<string, Cents> {
  const bal: Record<string, Cents> = Object.fromEntries(ctx.personIds.map((id) => [id, 0]))
  if (ctx.splitsEnabled === false) return bal
  for (const t of transactions) {
    // Paid from joint money: nobody fronted anything for anyone else.
    if (t.paidBy === JOINT_PAYER || t.type === 'transfer') continue
    // Income received on behalf of others means the receiver owes them their share.
    const sign = t.type === 'income' ? -1 : 1
    bal[t.paidBy] = (bal[t.paidBy] ?? 0) + sign * t.amount
    for (const [pid, share] of Object.entries(splitAmount(t.amount, t.ownership, ctx))) {
      bal[pid] = (bal[pid] ?? 0) - sign * share
    }
  }
  for (const s of settlements) {
    bal[s.from] = (bal[s.from] ?? 0) + s.amount
    bal[s.to] = (bal[s.to] ?? 0) - s.amount
  }
  return bal
}

export interface Transfer {
  from: string
  to: string
  amount: Cents
}

/** Minimal set of payments that settles all balances (greedy; optimal for two people). */
export function settleUp(balances: Record<string, Cents>): Transfer[] {
  const debtors = Object.entries(balances)
    .filter(([, v]) => v < 0)
    .map(([id, v]) => ({ id, amount: -v }))
    .sort((a, b) => b.amount - a.amount)
  const creditors = Object.entries(balances)
    .filter(([, v]) => v > 0)
    .map(([id, v]) => ({ id, amount: v }))
    .sort((a, b) => b.amount - a.amount)
  const out: Transfer[] = []
  let i = 0
  let j = 0
  while (i < debtors.length && j < creditors.length) {
    const amount = Math.min(debtors[i].amount, creditors[j].amount)
    if (amount > 0) out.push({ from: debtors[i].id, to: creditors[j].id, amount })
    debtors[i].amount -= amount
    creditors[j].amount -= amount
    if (debtors[i].amount === 0) i++
    if (creditors[j].amount === 0) j++
  }
  return out
}
