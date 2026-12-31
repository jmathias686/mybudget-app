import { addDays, fyRange } from './dates'
import { effectiveOccurrences, type PlannedLine } from './recurrence'
import type {
  Allocation,
  Cents,
  HouseholdDoc,
  IncomeSource,
  ISODate,
  OccurrenceException,
  Ownership,
  PlanDoc,
  RecurringItem,
  Transaction,
  TransferSeries,
} from './schema'
import { JOINT_PAYER } from './schema'

export type SeriesKind = 'incomes' | 'recurring' | 'allocations' | 'transfers'
export type SeriesItem = IncomeSource | RecurringItem | Allocation | TransferSeries
export const SERIES_KINDS: SeriesKind[] = ['incomes', 'recurring', 'allocations', 'transfers']

export const SERIES_LABEL: Record<SeriesKind, string> = {
  incomes: 'Income',
  recurring: 'Regular expense',
  allocations: 'Savings transfer',
  transfers: 'Transfer between accounts',
}

/** One occurrence of a scheduled series, plus its virtual transaction (what is assumed to have happened). */
export interface ScheduledEntry {
  key: string
  kind: SeriesKind
  itemId: string
  fy: number
  originalDate: ISODate
  date: ISODate
  amount: Cents
  baseAmount: Cents
  skipped: boolean
  edited: boolean
  tx: Transaction
}

export function lineOf(kind: SeriesKind, item: SeriesItem): PlannedLine {
  const amount = kind === 'incomes' ? (item as IncomeSource).netAmount : (item as RecurringItem | Allocation | TransferSeries).amount
  return { amount, schedule: item.schedule, overrides: item.overrides, exceptions: item.exceptions }
}

export function seriesAmount(kind: SeriesKind, item: SeriesItem): Cents {
  return lineOf(kind, item).amount
}

/** Who normally pays for an occurrence: the earner for income, else the series payer, else the owner / joint money. */
export function defaultPayer(kind: SeriesKind, item: SeriesItem): string {
  if (kind === 'incomes') return (item as IncomeSource).personId
  if (kind === 'transfers') return (item as TransferSeries).paidBy ?? JOINT_PAYER
  const { paidBy, ownership } = item as RecurringItem | Allocation
  return paidBy ?? (ownership.type === 'personal' ? ownership.personId : JOINT_PAYER)
}

/** Whose money a series is (income: the earner; transfers: shared). */
export function seriesOwnership(kind: SeriesKind, item: SeriesItem): Ownership {
  if (kind === 'incomes') return { type: 'personal', personId: (item as IncomeSource).personId }
  if (kind === 'transfers') return { type: 'joint', split: { method: 'household-default' } }
  return (item as RecurringItem | Allocation).ownership
}

export function seriesName(kind: SeriesKind, item: SeriesItem, household: HouseholdDoc): string {
  if (kind === 'allocations') {
    const a = item as Allocation
    return a.notes || `To ${household.buckets.find((b) => b.id === a.bucketId)?.name ?? 'savings'}`
  }
  return (item as IncomeSource | RecurringItem | TransferSeries).name
}

export const rootId = (i: SeriesItem) => i.copiedFrom ?? i.id

const entryKey = (kind: SeriesKind, itemId: string, originalDate: ISODate) => `${kind}:${itemId}:${originalDate}`

/** Legacy link: a ledger transaction that records a planned occurrence replaces the assumed one. */
export const linkKey = (itemId: string, date: ISODate) => `${itemId}|${date}`

/**
 * Occurrences of every series in a plan within [from, to] (clipped to the plan's financial year).
 * Savings transfers only apply to savings/investment buckets – "spending" buckets are budgets, not transfers.
 */
export function scheduledEntries(
  plan: PlanDoc,
  household: HouseholdDoc,
  from: ISODate,
  to: ISODate,
  { includeSkipped = false, linked = new Set<string>() }: { includeSkipped?: boolean; linked?: Set<string> } = {},
): ScheduledEntry[] {
  const range = fyRange(plan.fy, household.settings.fyStartMonth)
  const lo = from > range.start ? from : range.start
  const hi = to < range.end ? to : range.end
  if (lo > hi) return []
  const bucketKind = new Map(household.buckets.map((b) => [b.id, b.kind]))
  const bucketAccount = new Map(household.buckets.map((b) => [b.id, b.accountId]))
  const out: ScheduledEntry[] = []

  const add = (kind: SeriesKind, item: SeriesItem) => {
    const line = lineOf(kind, item)
    for (const o of effectiveOccurrences(line, lo, hi, { includeSkipped })) {
      if (linked.has(linkKey(item.id, o.originalDate))) continue
      const key = entryKey(kind, item.id, o.originalDate)
      const base = {
        id: key,
        date: o.date,
        amount: Math.max(o.amount, 1),
        paidBy: o.exception?.paidBy ?? defaultPayer(kind, item),
        notes: o.exception?.note,
        accountId: o.exception?.accountId ?? (item as RecurringItem).accountId,
        createdAt: item.createdAt,
        createdBy: item.createdBy,
        updatedAt: item.updatedAt,
        updatedBy: item.updatedBy,
      }
      let tx: Transaction
      if (kind === 'incomes') {
        const inc = item as IncomeSource
        tx = {
          ...base,
          type: 'income',
          description: inc.name,
          categoryId: o.exception?.categoryId ?? inc.categoryId,
          ownership: { type: 'personal', personId: inc.personId },
        }
      } else if (kind === 'recurring') {
        const r = item as RecurringItem
        tx = {
          ...base,
          type: 'expense',
          description: r.name,
          categoryId: o.exception?.categoryId ?? r.categoryId,
          ownership: o.exception?.ownership ?? r.ownership,
        }
      } else if (kind === 'allocations') {
        const a = item as Allocation
        tx = {
          ...base,
          type: 'savings',
          description: seriesName(kind, item, household),
          bucketId: a.bucketId,
          accountId: o.exception?.accountId ?? a.accountId,
          toAccountId: bucketAccount.get(a.bucketId),
          ownership: o.exception?.ownership ?? a.ownership,
        }
      } else {
        const tr = item as TransferSeries
        tx = {
          ...base,
          type: 'transfer',
          description: tr.name,
          accountId: o.exception?.accountId ?? tr.fromAccountId,
          toAccountId: tr.toAccountId,
          ownership: { type: 'joint', split: { method: 'household-default' } },
        }
      }
      out.push({
        key,
        kind,
        itemId: item.id,
        fy: plan.fy,
        originalDate: o.originalDate,
        date: o.date,
        amount: o.amount,
        baseAmount: line.amount,
        skipped: o.skipped,
        edited: !!o.exception && !o.skipped,
        tx,
      })
    }
  }

  plan.incomes.forEach((i) => add('incomes', i))
  plan.recurring.forEach((r) => add('recurring', r))
  plan.allocations.filter((a) => bucketKind.get(a.bucketId) !== 'spending').forEach((a) => add('allocations', a))
  ;(plan.transfers ?? []).forEach((t) => add('transfers', t))
  // Zero-amount occurrences (e.g. a $0 placeholder) are not real money movements.
  return out.filter((e) => e.amount > 0 || e.skipped).sort((a, b) => a.date.localeCompare(b.date))
}

// ---------- Series operations (pure: return a new PlanDoc) ----------

type Touch = { actor: string; now: string }

function mapItem(plan: PlanDoc, kind: SeriesKind, itemId: string, fn: (item: SeriesItem) => SeriesItem | null): PlanDoc {
  const list = ((plan[kind] ?? []) as SeriesItem[]).flatMap((item) => {
    if (item.id !== itemId) return [item]
    const next = fn(item)
    return next ? [next] : []
  })
  return { ...plan, [kind]: list }
}

const touched = <T extends SeriesItem>(item: T, t: Touch): T => ({ ...item, updatedAt: t.now, updatedBy: t.actor })

function withAmount(kind: SeriesKind, item: SeriesItem, amount: Cents | undefined): SeriesItem {
  if (amount === undefined) return item
  return kind === 'incomes' ? { ...item, netAmount: amount } : { ...item, amount }
}

function filterExceptions(item: SeriesItem, keep: (date: ISODate) => boolean): SeriesItem['exceptions'] {
  const entries = Object.entries(item.exceptions ?? {}).filter(([d]) => keep(d))
  return entries.length ? Object.fromEntries(entries) : undefined
}

/** Edits (or with `null`, restores) a single occurrence. */
export function setOccurrenceException(
  plan: PlanDoc,
  kind: SeriesKind,
  itemId: string,
  originalDate: ISODate,
  exception: OccurrenceException | null,
  t: Touch,
): PlanDoc {
  return mapItem(plan, kind, itemId, (item) => {
    const exceptions = { ...(item.exceptions ?? {}) }
    if (exception === null) delete exceptions[originalDate]
    else exceptions[originalDate] = exception
    return touched({ ...item, exceptions: Object.keys(exceptions).length ? exceptions : undefined }, t)
  })
}

/** "Delete this and all future occurrences": ends the series the day before. Deletes it if nothing would remain. */
export function endSeriesBefore(plan: PlanDoc, kind: SeriesKind, itemId: string, originalDate: ISODate, t: Touch): PlanDoc {
  return mapItem(plan, kind, itemId, (item) => {
    if (originalDate <= item.schedule.startDate) return null
    return touched(
      {
        ...item,
        schedule: { ...item.schedule, endDate: addDays(originalDate, -1) },
        exceptions: filterExceptions(item, (d) => d < originalDate),
      },
      t,
    )
  })
}

/** Ends the series on `lastDate` (inclusive). Deletes it if that is before its first occurrence. */
export function endSeriesOn(plan: PlanDoc, kind: SeriesKind, itemId: string, lastDate: ISODate, t: Touch): PlanDoc {
  return mapItem(plan, kind, itemId, (item) => {
    if (lastDate < item.schedule.startDate) return null
    return touched(
      { ...item, schedule: { ...item.schedule, endDate: lastDate }, exceptions: filterExceptions(item, (d) => d <= lastDate) },
      t,
    )
  })
}

export interface SeriesPatch {
  amount?: Cents
  paidBy?: string
  /** New date for the first changed occurrence (shifts the cycle from there on). */
  date?: ISODate
  /** Income / regular expense category. */
  categoryId?: string
  /** Account it's paid from (transfers: the from-account); '' clears it. */
  accountId?: string
  /** Regular expenses and savings: whose cost / savings it is. */
  ownership?: Ownership
}

function applyPatch(kind: SeriesKind, item: SeriesItem, patch: SeriesPatch): SeriesItem {
  let next = withAmount(kind, item, patch.amount)
  if (patch.paidBy !== undefined && kind !== 'incomes') next = { ...next, paidBy: patch.paidBy } as SeriesItem
  if (patch.categoryId !== undefined && (kind === 'incomes' || kind === 'recurring')) next = { ...next, categoryId: patch.categoryId } as SeriesItem
  if (patch.accountId !== undefined)
    next = (kind === 'transfers' ? { ...next, fromAccountId: patch.accountId } : { ...next, accountId: patch.accountId || undefined }) as SeriesItem
  if (patch.ownership !== undefined && (kind === 'recurring' || kind === 'allocations')) next = { ...next, ownership: patch.ownership } as SeriesItem
  return next
}

/** Applies a change to every occurrence of the series (exceptions on individual occurrences are kept). */
export function updateSeries(plan: PlanDoc, kind: SeriesKind, itemId: string, patch: SeriesPatch, t: Touch): PlanDoc {
  return mapItem(plan, kind, itemId, (item) => touched(applyPatch(kind, item, patch), t))
}

/**
 * "This and following": the original series ends before `originalDate` and a new series with the change starts there.
 * When the occurrence is the first one the series is simply updated in place.
 */
export function splitSeriesAt(
  plan: PlanDoc,
  kind: SeriesKind,
  itemId: string,
  originalDate: ISODate,
  patch: SeriesPatch,
  newId: string,
  t: Touch,
): PlanDoc {
  const item = ((plan[kind] ?? []) as SeriesItem[]).find((x) => x.id === itemId)
  if (!item) return plan
  const startDate = patch.date ?? originalDate
  const shifted = startDate !== originalDate

  let following = applyPatch(kind, item, patch)
  following = {
    ...following,
    schedule: { ...item.schedule, startDate },
    // Later exceptions stay attached to their dates unless the cycle itself moved.
    exceptions: shifted ? undefined : filterExceptions(item, (d) => d > originalDate),
  }

  if (originalDate <= item.schedule.startDate) {
    return mapItem(plan, kind, itemId, () => touched(following, t))
  }
  const ended = endSeriesBefore(plan, kind, itemId, originalDate, t)
  // Linked to the chain root so amount history / price changes can be shown.
  const created = { ...following, id: newId, copiedFrom: rootId(item), createdAt: t.now, createdBy: t.actor, updatedAt: t.now, updatedBy: t.actor }
  return { ...ended, [kind]: [...((ended[kind] ?? []) as SeriesItem[]), created] }
}

export function deleteSeries(plan: PlanDoc, kind: SeriesKind, itemId: string): PlanDoc {
  return mapItem(plan, kind, itemId, () => null)
}


function cloneInto<T extends SeriesItem>(items: T[], newId: () => string, t: Touch): T[] {
  return items.map((i) => ({
    ...i,
    id: newId(),
    copiedFrom: rootId(i),
    exceptions: undefined,
    overrides: undefined,
    createdAt: t.now,
    createdBy: t.actor,
    updatedAt: t.now,
    updatedBy: t.actor,
  }))
}

/** Series in `previous` that continue past its FY but have no copy in `current` (e.g. started last FY). */
export function ongoingSeries(previous: PlanDoc, current: PlanDoc | undefined, currentFyStart: ISODate): Array<{ kind: SeriesKind; item: SeriesItem }> {
  const present = new Set(SERIES_KINDS.flatMap((k) => ((current?.[k] ?? []) as SeriesItem[]).map(rootId)))
  return SERIES_KINDS.flatMap((kind) =>
    ((previous[kind] ?? []) as SeriesItem[])
      .filter((i) => (!i.schedule.endDate || i.schedule.endDate >= currentFyStart) && i.schedule.frequency !== 'once')
      .filter((i) => !present.has(rootId(i)))
      .map((item) => ({ kind, item })),
  )
}

/** Adds the ongoing series of `previous` into `current` (fresh ids, linked via `copiedFrom`). */
export function carryOver(previous: PlanDoc, current: PlanDoc, currentFyStart: ISODate, newId: () => string, t: Touch): PlanDoc {
  const next = { ...current }
  for (const kind of SERIES_KINDS) {
    const items = ongoingSeries(previous, current, currentFyStart)
      .filter((x) => x.kind === kind)
      .map((x) => x.item)
    ;(next as Record<SeriesKind, SeriesItem[]>)[kind] = [...((current[kind] ?? []) as SeriesItem[]), ...cloneInto(items, newId, t)]
  }
  return next
}

/** Starts a new FY plan from an existing one (fresh ids, no per-occurrence exceptions or month overrides). */
export function copyPlan(from: PlanDoc, toFy: number, toFyStart: ISODate, newId: () => string, t: Touch): PlanDoc {
  return carryOver(from, { ...from, fy: toFy, incomes: [], recurring: [], allocations: [], transfers: [], categoryBudgets: { ...(from.categoryBudgets ?? {}) } }, toFyStart, newId, t)
}
