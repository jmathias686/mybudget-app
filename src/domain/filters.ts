import { destinationOf } from './accounts'
import type { SeriesItem, SeriesKind } from './scheduled'
import type { Account, Allocation, Bucket, HouseholdDoc, IncomeSource, PlanDoc, RecurringItem, Transaction, TransferSeries } from './schema'
import type { Scope } from './splits'

/** Pseudo account id for entries that don't name an account. */
export const NO_ACCOUNT = 'none'

/** Global filters shared by every tab (the person filter is the separate `Scope`). Empty list = no filter. */
export interface Filters {
  accountIds: string[]
  categoryIds: string[]
  goalIds: string[]
}

export const NO_FILTERS: Filters = { accountIds: [], categoryIds: [], goalIds: [] }

export const isFiltering = (f: Filters) => f.accountIds.length + f.categoryIds.length + f.goalIds.length > 0
/** A category or goal filter is set (entries must be for one of them). */
export const filtersWhat = (f: Filters) => f.categoryIds.length + f.goalIds.length > 0

function accountsMatch(ids: Array<string | undefined>, f: Filters): boolean {
  if (f.accountIds.length === 0) return true
  const named = ids.filter((id): id is string => !!id)
  if (named.length === 0) return f.accountIds.includes(NO_ACCOUNT)
  return named.some((id) => f.accountIds.includes(id))
}

function whatMatches(categoryId: string | undefined, goalId: string | undefined, f: Filters): boolean {
  if (!filtersWhat(f)) return true
  return (!!categoryId && f.categoryIds.includes(categoryId)) || (!!goalId && f.goalIds.includes(goalId))
}

/** Money moving out of or into a filtered account counts; so does an entry for a filtered category or goal. */
export function matchesTransaction(t: Transaction, f: Filters, household: HouseholdDoc): boolean {
  return accountsMatch([t.accountId, destinationOf(t, household)], f) && whatMatches(t.categoryId, t.bucketId, f)
}

export function matchesSeries(kind: SeriesKind, item: SeriesItem, f: Filters, household: HouseholdDoc): boolean {
  switch (kind) {
    case 'incomes': {
      const i = item as IncomeSource
      return accountsMatch([i.accountId], f) && whatMatches(i.categoryId, undefined, f)
    }
    case 'recurring': {
      const r = item as RecurringItem
      return accountsMatch([r.accountId], f) && whatMatches(r.categoryId, undefined, f)
    }
    case 'allocations': {
      const a = item as Allocation
      const goalAccount = household.buckets.find((b) => b.id === a.bucketId)?.accountId
      return accountsMatch([a.accountId, goalAccount], f) && whatMatches(undefined, a.bucketId, f)
    }
    case 'transfers': {
      const tr = item as TransferSeries
      return accountsMatch([tr.fromAccountId, tr.toAccountId], f) && whatMatches(undefined, undefined, f)
    }
  }
}

/** The plan with only the series (and category budgets) that match the filters. */
export function filterPlan(plan: PlanDoc, f: Filters, household: HouseholdDoc): PlanDoc {
  if (!isFiltering(f)) return plan
  const keep = <T extends SeriesItem>(kind: SeriesKind, items: T[]) => items.filter((i) => matchesSeries(kind, i, f, household))
  return {
    ...plan,
    incomes: keep('incomes', plan.incomes),
    recurring: keep('recurring', plan.recurring),
    allocations: keep('allocations', plan.allocations),
    transfers: keep('transfers', plan.transfers ?? []),
    categoryBudgets: filtersWhat(f)
      ? Object.fromEntries(Object.entries(plan.categoryBudgets ?? {}).filter(([id]) => f.categoryIds.includes(id)))
      : plan.categoryBudgets,
  }
}

type Owned = { type: 'personal'; personId: string } | { type: 'joint' }

/** Whether something owned by a person / jointly belongs in the selected person view (shared items only while splits are on). */
export function ownerVisible(ownership: Owned, scope: Scope, splitsOn: boolean): boolean {
  switch (scope.kind) {
    case 'household':
      return true
    case 'joint':
      return ownership.type === 'joint'
    case 'person':
      return ownership.type === 'personal' ? ownership.personId === scope.personId : splitsOn
  }
}

export function accountVisible(a: Account, f: Filters, scope: Scope, splitsOn: boolean): boolean {
  return ownerVisible(a.ownership, scope, splitsOn) && (f.accountIds.length === 0 || f.accountIds.includes(a.id))
}

export function goalVisible(g: Bucket, f: Filters, scope: Scope, splitsOn: boolean): boolean {
  return (
    ownerVisible(g.ownership, scope, splitsOn) &&
    (f.accountIds.length === 0 || f.accountIds.includes(g.accountId ?? NO_ACCOUNT)) &&
    (f.goalIds.length === 0 || f.goalIds.includes(g.id))
  )
}

/** Drops ids that no longer exist or are archived (e.g. saved on this device before an account was removed). */
export function cleanFilters(f: Partial<Filters> | undefined, household: HouseholdDoc): Filters {
  const live = <T extends { id: string; archived: boolean }>(list: T[]) => new Set(list.filter((x) => !x.archived).map((x) => x.id))
  const accounts = live(household.accounts)
  const categories = live(household.categories)
  const goals = live(household.buckets)
  return {
    accountIds: (f?.accountIds ?? []).filter((id) => id === NO_ACCOUNT || accounts.has(id)),
    categoryIds: (f?.categoryIds ?? []).filter((id) => categories.has(id)),
    goalIds: (f?.goalIds ?? []).filter((id) => goals.has(id)),
  }
}
