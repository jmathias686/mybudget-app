import type { Cents, Ownership, Person, SplitRule } from './schema'

export interface SplitContext {
  /** Household member ids in display order (used for deterministic rounding). */
  personIds: string[]
  defaultSplit: SplitRule
  /** Planned net income per person for the FY – used by the `income-ratio` rule. */
  incomeWeights: Record<string, number>
  /** false = pooled money: person views show personal items only and nobody owes anybody. Default true. */
  splitsEnabled?: boolean
}

export type Scope = { kind: 'household' } | { kind: 'person'; personId: string } | { kind: 'joint' }

function equalWeights(ids: string[]): Record<string, number> {
  return Object.fromEntries(ids.map((id) => [id, 1]))
}

/** Resolves a rule into weights (or fixed amounts) over the household members. */
export function resolveSplit(
  rule: SplitRule,
  ctx: SplitContext,
): { kind: 'weights'; weights: Record<string, number> } | { kind: 'fixed'; amounts: Record<string, Cents> } {
  switch (rule.method) {
    case 'household-default':
      return ctx.defaultSplit.method === 'household-default'
        ? { kind: 'weights', weights: equalWeights(ctx.personIds) }
        : resolveSplit(ctx.defaultSplit, ctx)
    case 'equal':
      return { kind: 'weights', weights: equalWeights(ctx.personIds) }
    case 'weights':
      return { kind: 'weights', weights: rule.weights }
    case 'income-ratio': {
      const total = ctx.personIds.reduce((s, id) => s + (ctx.incomeWeights[id] ?? 0), 0)
      return total > 0
        ? { kind: 'weights', weights: ctx.incomeWeights }
        : { kind: 'weights', weights: equalWeights(ctx.personIds) }
    }
    case 'fixed':
      return { kind: 'fixed', amounts: rule.amounts }
  }
}

/**
 * Splits `total` cents by weights using the largest-remainder method, so the parts always sum exactly to `total`.
 * Ties go to people earlier in `order`.
 */
export function allocateCents(total: Cents, weights: Record<string, number>, order: string[]): Record<string, Cents> {
  const ids = order.filter((id) => (weights[id] ?? 0) > 0)
  const W = ids.reduce((s, id) => s + weights[id], 0)
  if (ids.length === 0 || W <= 0) return allocateCents(total, equalWeights(order), order)

  const sign = total < 0 ? -1 : 1
  const abs = Math.abs(total)
  const raw = ids.map((id) => ({ id, exact: (abs * weights[id]) / W }))
  const result: Record<string, Cents> = Object.fromEntries(order.map((id) => [id, 0]))
  let assigned = 0
  for (const r of raw) {
    result[r.id] = Math.floor(r.exact)
    assigned += result[r.id]
  }
  let remainder = abs - assigned
  const byFraction = [...raw].sort((a, b) => b.exact - Math.floor(b.exact) - (a.exact - Math.floor(a.exact)))
  for (let i = 0; remainder > 0; i = (i + 1) % byFraction.length, remainder--) result[byFraction[i].id] += 1
  if (sign < 0) for (const id of order) result[id] = -result[id]
  return result
}

/** Each person's share of an amount, given who owns it. */
export function splitAmount(amount: Cents, ownership: Ownership, ctx: SplitContext): Record<string, Cents> {
  if (ownership.type === 'personal') return { [ownership.personId]: amount }
  const resolved = resolveSplit(ownership.split, ctx)
  if (resolved.kind === 'fixed') {
    const fixedTotal = ctx.personIds.reduce((s, id) => s + (resolved.amounts[id] ?? 0), 0)
    if (fixedTotal === amount) return { ...resolved.amounts }
    return allocateCents(amount, resolved.amounts, ctx.personIds)
  }
  return allocateCents(amount, resolved.weights, ctx.personIds)
}

/**
 * Pins a joint split to concrete percentages. Applied to actual transactions when saved, so later changes to the
 * household default split or planned incomes never re-split past (possibly already settled) costs.
 */
export function freezeOwnership(ownership: Ownership, ctx: SplitContext): Ownership {
  if (ownership.type !== 'joint' || ownership.split.method === 'fixed' || ownership.split.method === 'weights') return ownership
  const resolved = resolveSplit(ownership.split, ctx)
  if (resolved.kind === 'fixed') return { type: 'joint', split: { method: 'fixed', amounts: resolved.amounts } }
  const total = ctx.personIds.reduce((s, id) => s + (resolved.weights[id] ?? 0), 0)
  const weights = Object.fromEntries(
    ctx.personIds.map((id) => [id, total > 0 ? Math.round(((resolved.weights[id] ?? 0) / total) * 10_000) / 100 : 0]),
  )
  return { type: 'joint', split: { method: 'weights', weights } }
}

/** The part of `amount` that is visible in the selected scope. */
export function scopedAmount(amount: Cents, ownership: Ownership, scope: Scope, ctx: SplitContext): Cents {
  switch (scope.kind) {
    case 'household':
      return amount
    case 'joint':
      return ownership.type === 'joint' ? amount : 0
    case 'person':
      if (ownership.type === 'personal') return ownership.personId === scope.personId ? amount : 0
      if (ctx.splitsEnabled === false) return 0
      return splitAmount(amount, ownership, ctx)[scope.personId] ?? 0
  }
}

/** Human readable split, e.g. "50/50", "60/40", "Income ratio (55/45)". */
export function describeSplit(rule: SplitRule, people: Person[], ctx: SplitContext): string {
  if (ctx.splitsEnabled === false) return 'Shared'
  const pct = (weights: Record<string, number>) => {
    const parts = allocateCents(10_000, weights, ctx.personIds)
    return people.map((p) => Math.round((parts[p.id] ?? 0) / 100)).join('/')
  }
  const resolved = resolveSplit(rule, ctx)
  const ratio = resolved.kind === 'weights' ? pct(resolved.weights) : 'fixed'
  switch (rule.method) {
    case 'household-default':
      return `Default (${describeSplit(ctx.defaultSplit.method === 'household-default' ? { method: 'equal' } : ctx.defaultSplit, people, ctx)})`
    case 'income-ratio':
      return `Income ratio (${ratio})`
    case 'fixed':
      return 'Fixed amounts'
    default:
      return ratio
  }
}
