import { INVESTMENT_KINDS } from './accounts'
import { fyMonths, monthOf } from './dates'
import { sum } from './money'
import { amountInMonth } from './recurrence'
import type { Cents, HouseholdDoc, Ownership, PlanDoc, Transaction, YearMonth } from './schema'
import { splitAmount, type Scope, type SplitContext } from './splits'

export const HOUSING_GROUP = 'Housing'
export const JOINT_KEY = 'joint'

export interface MonthFigures {
  month: YearMonth
  income: Cents
  incomeByPerson: Record<string, Cents>
  expenses: Cents
  expensesByCategory: Record<string, Cents>
  expensesByGroup: Record<string, Cents>
  /** Personal items keyed by person id, joint items under `joint` (amounts already scoped). */
  expensesByOwner: Record<string, Cents>
  housing: Cents
  /** Savings + investment buckets. */
  savings: Cents
  /** Spending money: allocations to spending pots (each person's and shared) – planned everyday/one-off spend. Plan only. */
  spending: Cents
  byBucket: Record<string, Cents>
}

function emptyFigures(month: YearMonth): MonthFigures {
  return {
    month,
    income: 0,
    incomeByPerson: {},
    expenses: 0,
    expensesByCategory: {},
    expensesByGroup: {},
    expensesByOwner: {},
    housing: 0,
    savings: 0,
    spending: 0,
    byBucket: {},
  }
}

const add = (rec: Record<string, Cents>, key: string, value: Cents) => {
  if (value !== 0) rec[key] = (rec[key] ?? 0) + value
}

/** Per-person shares of an amount, restricted to the selected scope. */
export function scopedShares(
  amount: Cents,
  ownership: Ownership,
  scope: Scope,
  ctx: SplitContext,
): Record<string, Cents> {
  if (scope.kind === 'joint' && ownership.type !== 'joint') return {}
  if (scope.kind === 'person' && ownership.type === 'joint' && ctx.splitsEnabled === false) return {}
  const shares = splitAmount(amount, ownership, ctx)
  if (scope.kind === 'person') return { [scope.personId]: shares[scope.personId] ?? 0 }
  return shares
}

function lookups(household: HouseholdDoc) {
  return {
    categoryGroup: new Map(household.categories.map((c) => [c.id, c.group])),
    bucketKind: new Map(household.buckets.map((b) => [b.id, b.kind])),
  }
}

function addExpense(
  f: MonthFigures,
  amount: Cents,
  ownership: Ownership,
  categoryId: string | undefined,
  scope: Scope,
  ctx: SplitContext,
  categoryGroup: Map<string, string>,
) {
  const scoped = sum(Object.values(scopedShares(amount, ownership, scope, ctx)))
  if (scoped === 0) return
  const cat = categoryId ?? 'uncategorised'
  const group = categoryGroup.get(cat) ?? 'Other'
  f.expenses += scoped
  add(f.expensesByCategory, cat, scoped)
  add(f.expensesByGroup, group, scoped)
  add(f.expensesByOwner, ownership.type === 'joint' ? JOINT_KEY : ownership.personId, scoped)
  if (group === HOUSING_GROUP) f.housing += scoped
}

/** Planned figures for one month from the FY plan. */
export function projectMonth(
  plan: PlanDoc,
  household: HouseholdDoc,
  month: YearMonth,
  scope: Scope,
  ctx: SplitContext,
): MonthFigures {
  const f = emptyFigures(month)
  const { categoryGroup, bucketKind } = lookups(household)

  for (const inc of plan.incomes) {
    const amount = amountInMonth({ amount: inc.netAmount, schedule: inc.schedule, overrides: inc.overrides }, month)
    for (const [pid, v] of Object.entries(
      scopedShares(amount, { type: 'personal', personId: inc.personId }, scope, ctx),
    )) {
      f.income += v
      add(f.incomeByPerson, pid, v)
    }
  }

  for (const item of plan.recurring) {
    addExpense(f, amountInMonth(item, month), item.ownership, item.categoryId, scope, ctx, categoryGroup)
  }

  for (const alloc of plan.allocations) {
    const scoped = sum(Object.values(scopedShares(amountInMonth(alloc, month), alloc.ownership, scope, ctx)))
    if (scoped === 0) continue
    add(f.byBucket, alloc.bucketId, scoped)
    if (bucketKind.get(alloc.bucketId) === 'spending') f.spending += scoped
    else f.savings += scoped
  }
  const joint = { type: 'joint', split: { method: 'household-default' } } as const
  for (const tr of plan.transfers ?? []) {
    const invested = investedBy(tr.fromAccountId, tr.toAccountId, household, amountInMonth(tr, month))
    if (invested !== 0) f.savings += sum(Object.values(scopedShares(invested, joint, scope, ctx)))
  }
  return f
}

/** Actual figures for one month from recorded transactions. */
export function actualMonth(
  transactions: Transaction[],
  household: HouseholdDoc,
  month: YearMonth,
  scope: Scope,
  ctx: SplitContext,
): MonthFigures {
  const f = emptyFigures(month)
  const { categoryGroup } = lookups(household)
  for (const t of transactions) {
    if (monthOf(t.date) !== month) continue
    if (t.type === 'expense') {
      addExpense(f, t.amount, t.ownership, t.categoryId, scope, ctx, categoryGroup)
    } else if (t.type === 'income') {
      for (const [pid, v] of Object.entries(scopedShares(t.amount, t.ownership, scope, ctx))) {
        f.income += v
        add(f.incomeByPerson, pid, v)
      }
    } else if (t.type === 'savings') {
      const scoped = sum(Object.values(scopedShares(t.amount, t.ownership, scope, ctx)))
      f.savings += scoped
      if (t.bucketId) add(f.byBucket, t.bucketId, scoped)
    } else {
      f.savings += sum(Object.values(scopedShares(investedBy(t.accountId, t.toAccountId, household, t.amount), t.ownership, scope, ctx)))
    }
  }
  return f
}

/**
 * Transfers just move money, except into or out of investment accounts (managed funds, shares, investment):
 * cash → investment counts as saved, investment → cash as un-saved.
 */
export function investedBy(fromId: string | undefined, toId: string | undefined, household: HouseholdDoc, amount: Cents): Cents {
  const kind = (id?: string) => household.accounts.find((a) => a.id === id)?.kind
  const isInv = (id?: string) => !!id && INVESTMENT_KINDS.includes(kind(id)!)
  if (isInv(toId) && !isInv(fromId)) return amount
  if (isInv(fromId) && !isInv(toId)) return -amount
  return 0
}

export const netOf = (f: MonthFigures): Cents => f.income - f.expenses
export const allocatedOf = (f: MonthFigures): Cents => f.savings + f.spending
/** "Asset remaining" in the Budget sheet. */
export const remainingOf = (f: MonthFigures): Cents => netOf(f) - allocatedOf(f)
/** "Asset distribution" in the Budget sheet: share of the net balance that has been allocated. */
export const allocatedPctOf = (f: MonthFigures): number | null => (netOf(f) > 0 ? allocatedOf(f) / netOf(f) : null)
/** Planned outflow = fixed expenses + discretionary (spendable) allocations. */
export const plannedSpendOf = (f: MonthFigures): Cents => f.expenses + f.spending
export const savingsRateOf = (f: MonthFigures): number | null => (f.income > 0 ? netOf(f) / f.income : null)
export const housingRatioOf = (f: MonthFigures): number | null => (f.income > 0 ? f.housing / f.income : null)

export function addFigures(a: MonthFigures, b: MonthFigures, month = a.month): MonthFigures {
  const merge = (x: Record<string, Cents>, y: Record<string, Cents>) => {
    const out = { ...x }
    for (const [k, v] of Object.entries(y)) add(out, k, v)
    return out
  }
  return {
    month,
    income: a.income + b.income,
    incomeByPerson: merge(a.incomeByPerson, b.incomeByPerson),
    expenses: a.expenses + b.expenses,
    expensesByCategory: merge(a.expensesByCategory, b.expensesByCategory),
    expensesByGroup: merge(a.expensesByGroup, b.expensesByGroup),
    expensesByOwner: merge(a.expensesByOwner, b.expensesByOwner),
    housing: a.housing + b.housing,
    savings: a.savings + b.savings,
    spending: a.spending + b.spending,
    byBucket: merge(a.byBucket, b.byBucket),
  }
}

export function totalFigures(list: MonthFigures[], label = 'total'): MonthFigures {
  return list.reduce((acc, f) => addFigures(acc, f, label), emptyFigures(label))
}

/** Planned FY net income per person, used for `income-ratio` splits. */
export function incomeWeights(plan: PlanDoc | undefined, fy: number, fyStartMonth: number): Record<string, number> {
  const weights: Record<string, number> = {}
  if (!plan) return weights
  for (const month of fyMonths(fy, fyStartMonth)) {
    for (const inc of plan.incomes) {
      add(
        weights,
        inc.personId,
        amountInMonth({ amount: inc.netAmount, schedule: inc.schedule, overrides: inc.overrides }, month),
      )
    }
  }
  return weights
}

export function buildSplitContext(household: HouseholdDoc, plan: PlanDoc | undefined, fy: number): SplitContext {
  return {
    personIds: household.people.map((p) => p.id),
    defaultSplit: household.settings.defaultSplit,
    incomeWeights: incomeWeights(plan, fy, household.settings.fyStartMonth),
    splitsEnabled: household.settings.trackSplits !== false,
  }
}

export interface FyMonthRow {
  month: YearMonth
  plan: MonthFigures
  actual: MonthFigures
}

/** `actuals` = recorded transactions plus assumed scheduled occurrences up to today. */
export function fySeries(
  plan: PlanDoc,
  actuals: Transaction[],
  household: HouseholdDoc,
  fy: number,
  scope: Scope,
  ctx: SplitContext,
): FyMonthRow[] {
  return fyMonths(fy, household.settings.fyStartMonth).map((month) => ({
    month,
    plan: projectMonth(plan, household, month, scope, ctx),
    actual: actualMonth(actuals, household, month, scope, ctx),
  }))
}
