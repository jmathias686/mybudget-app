import type { Category, Ownership, Transaction, YearMonth } from './schema'
import { monthOf } from './dates'

/** Fields a bulk edit can set on several one-off entries at once. */
export interface BulkPatch {
  categoryId?: string
  /** '' clears the account. */
  accountId?: string
  paidBy?: string
  ownership?: Ownership
}

export type BulkAction = { type: 'edit'; patch: BulkPatch } | { type: 'delete' }

/** Applies a patch to one entry. A category only applies to expenses and income of a matching kind. */
export function applyBulkPatch(t: Transaction, patch: BulkPatch, categories: Category[]): Transaction {
  let next = t
  if (patch.categoryId !== undefined && (t.type === 'expense' || t.type === 'income')) {
    const kind = categories.find((c) => c.id === patch.categoryId)?.kind
    if (kind === (t.type === 'income' ? 'income' : 'expense')) next = { ...next, categoryId: patch.categoryId }
  }
  if (patch.accountId !== undefined) next = { ...next, accountId: patch.accountId || undefined }
  if (patch.paidBy !== undefined) next = { ...next, paidBy: patch.paidBy }
  if (patch.ownership !== undefined && t.type !== 'income' && t.type !== 'transfer') next = { ...next, ownership: patch.ownership }
  return next
}

/** How many of the entries a patch would actually change (for the confirmation). */
export function countChanged(ts: Transaction[], patch: BulkPatch, categories: Category[]): number {
  return ts.filter((t) => JSON.stringify(applyBulkPatch(t, patch, categories)) !== JSON.stringify(t)).length
}

/** Groups entries by the ledger month they're stored in. */
export function byMonth(ts: Transaction[]): Map<YearMonth, Transaction[]> {
  const out = new Map<YearMonth, Transaction[]>()
  for (const t of ts) out.set(monthOf(t.date), [...(out.get(monthOf(t.date)) ?? []), t])
  return out
}

/** What merging categories touches (for the confirmation): one-off entries, regular items and loans. */
export function mergeImpact(
  fromIds: string[],
  ledgers: Record<string, { transactions: Transaction[] } | undefined>,
  plans: Record<number, { incomes: Array<{ categoryId?: string }>; recurring: Array<{ categoryId?: string }> }>,
  loans: Array<{ categoryId?: string }>,
): { entries: number; series: number; loans: number } {
  const from = new Set(fromIds)
  const hit = (x: { categoryId?: string }) => !!x.categoryId && from.has(x.categoryId)
  return {
    entries: Object.values(ledgers).reduce((s, l) => s + (l?.transactions.filter(hit).length ?? 0), 0),
    series: Object.values(plans).reduce((s, p) => s + [...p.incomes, ...p.recurring].filter(hit).length, 0),
    loans: loans.filter(hit).length,
  }
}
