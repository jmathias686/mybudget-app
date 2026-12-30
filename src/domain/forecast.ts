import { CASH_KINDS, flowFor, isLiability } from './accounts'
import { addDays, fyOf, fyRange } from './dates'
import { createPlan } from './defaults'
import { carryOver, scheduledEntries, type ScheduledEntry } from './scheduled'
import type { Cents, HouseholdDoc, ISODate, PlanDoc } from './schema'

/**
 * Scheduled occurrences in [from, to] across financial years. FYs without a saved plan are projected from the previous
 * FY's ongoing series (the same logic as "carry over"), so forecasts don't fall off a cliff on 1 July.
 */
export function forecastEntries(plans: Record<number, PlanDoc>, household: HouseholdDoc, from: ISODate, to: ISODate): ScheduledEntry[] {
  const fyStartMonth = household.settings.fyStartMonth
  const out: ScheduledEntry[] = []
  let previous: PlanDoc | undefined = plans[fyOf(from, fyStartMonth) - 1]
  let n = 0
  for (let fy = fyOf(from, fyStartMonth); fy <= fyOf(to, fyStartMonth); fy++) {
    const start = fyRange(fy, fyStartMonth).start
    const plan: PlanDoc | undefined =
      plans[fy] ??
      (previous ? carryOver(previous, createPlan(fy), start, () => `virtual-${fy}-${++n}`, { actor: 'forecast', now: start }) : undefined)
    if (plan) out.push(...scheduledEntries(plan, household, from, to))
    previous = plan
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

export interface ForecastPoint {
  date: ISODate
  totalCash: Cents
  byAccount: Record<string, Cents>
}

export interface LowBalanceWarning {
  accountId: string
  date: ISODate
  balance: Cents
}

export interface Forecast {
  points: ForecastPoint[]
  warnings: LowBalanceWarning[]
  lowest: Record<string, { date: ISODate; balance: Cents }>
  /** Scheduled occurrences that don't name an account, so they can't be placed (prompt to set one). */
  unassigned: number
}

/**
 * Projected account balances from today's estimated balances plus every scheduled occurrence up to `to`.
 * A warning is raised the first time a (non-credit) account is projected below zero.
 */
export function cashFlowForecast(
  household: HouseholdDoc,
  entries: ScheduledEntry[],
  balancesToday: Map<string, Cents>,
  today: ISODate,
  to: ISODate,
  stepDays = 7,
): Forecast {
  const accounts = household.accounts.filter((a) => !a.archived)
  const bal = new Map(accounts.map((a) => [a.id, balancesToday.get(a.id) ?? 0]))
  const lowest: Forecast['lowest'] = Object.fromEntries(accounts.map((a) => [a.id, { date: today, balance: bal.get(a.id)! }]))
  const warned = new Set<string>()
  const warnings: LowBalanceWarning[] = []
  const cash = accounts.filter((a) => CASH_KINDS.includes(a.kind))
  const snapshot = (date: ISODate): ForecastPoint => ({
    date,
    totalCash: cash.reduce((s, a) => s + bal.get(a.id)!, 0),
    byAccount: Object.fromEntries(bal),
  })

  const future = entries.filter((e) => !e.skipped && e.date > today && e.date <= to)
  const unassigned = future.filter((e) => !e.tx.accountId && !e.tx.toAccountId && e.tx.type !== 'savings').length
  const points: ForecastPoint[] = [snapshot(today)]
  let nextPoint = addDays(today, stepDays)
  for (const e of future) {
    while (e.date > nextPoint && nextPoint <= to) {
      points.push(snapshot(nextPoint))
      nextPoint = addDays(nextPoint, stepDays)
    }
    for (const a of accounts) {
      const flow = flowFor(a.id, e.tx, household)
      if (flow === 0) continue
      const v = bal.get(a.id)! + flow
      bal.set(a.id, v)
      if (v < lowest[a.id].balance) lowest[a.id] = { date: e.date, balance: v }
      if (v < 0 && !isLiability(a) && !warned.has(a.id)) {
        warned.add(a.id)
        warnings.push({ accountId: a.id, date: e.date, balance: v })
      }
    }
  }
  while (nextPoint <= to) {
    points.push(snapshot(nextPoint))
    nextPoint = addDays(nextPoint, stepDays)
  }
  return { points, warnings, lowest, unassigned }
}
