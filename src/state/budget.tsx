import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { fyMonths, fyOf, fyRange, monthOf, todayISO } from '../domain/dates'
import { normaliseRepayments, repaymentCandidates, repaymentIssues, type RepaymentIssue } from '../domain/loans'
import { shouldRecord, takeSnapshot, withSnapshot } from '../domain/networth'
import { accountMoney, goalBalance, summariseAccounts, type AccountsSummary } from '../domain/accounts'
import { createPlan } from '../domain/defaults'
import { applyBulkPatch, byMonth, type BulkAction } from '../domain/bulk'
import { checkHealth, type HealthFix, type HealthIssue } from '../domain/health'
import { accountVisible, cleanFilters, filterPlan, goalVisible, isFiltering, matchesTransaction, type Filters } from '../domain/filters'
import { buildSplitContext } from '../domain/projections'
import { newId, nowISO, removeById, stamp, upsertById } from '../domain/records'
import {
  carryOver,
  deleteSeries,
  endSeriesBefore,
  endSeriesOn,
  linkKey,
  ongoingSeries,
  scheduledEntries,
  setOccurrenceException,
  splitSeriesAt,
  updateSeries,
  type ScheduledEntry,
  type SeriesItem,
  type SeriesKind,
  type SeriesPatch,
} from '../domain/scheduled'
import {
  docPath,
  householdDocSchema,
  ledgerDocSchema,
  planDocSchema,
  SCHEMA_VERSION,
  type Account,
  type Audit,
  type Bucket,
  type HouseholdDoc,
  type LedgerDoc,
  type Loan,
  snapshotsDocSchema,
  type SnapshotsDoc,
  type OccurrenceException,
  type Person,
  type PlanDoc,
  type Settlement,
  type Transaction,
  type YearMonth,
} from '../domain/schema'
import { freezeOwnership, type Scope, type SplitContext } from '../domain/splits'
import { op } from '../storage/backend'
import { loadPrefs, savePrefs } from './prefs'
import { useSession, useUnlocked } from './session'

export type Draft<T> = Omit<T, keyof Audit> & Partial<Audit>
export type PlanKey = SeriesKind
type PlanItem<K extends PlanKey> = PlanDoc[K][number]

interface BudgetApi {
  household: HouseholdDoc
  /** Plan of the selected FY (empty if none saved yet). */
  plan: PlanDoc
  /** Every saved plan by FY. */
  plans: Record<number, PlanDoc>
  ledgers: Record<YearMonth, LedgerDoc | undefined>
  fy: number
  setFy(fy: number): void
  months: YearMonth[]
  today: string
  scope: Scope
  setScope(scope: Scope): void
  /** Account / category / goal filters shared by every tab (saved on this device). */
  filters: Filters
  setFilters(filters: Filters): void
  filtering: boolean
  /** The selected FY's plan, one-offs, occurrences and actuals narrowed to `filters` (person = `scope`, applied to amounts). */
  filtered: { plan: PlanDoc; transactions: Transaction[]; scheduled: ScheduledEntry[]; actuals: Transaction[] }
  matchesFilters(t: Transaction): boolean
  /** Accounts / goals shown for the selected person and filters. */
  accountVisible(a: Account): boolean
  goalVisible(g: Bucket): boolean
  ctx: SplitContext
  me: Person | undefined
  /** One-off (ad-hoc) transactions / settlements recorded in the selected FY. */
  transactions: Transaction[]
  settlements: Settlement[]
  /** Every occurrence of the selected FY's series (past and future, including skipped ones). */
  scheduled: ScheduledEntry[]
  /** What happened in the selected FY: one-off transactions + scheduled occurrences up to today. */
  actuals: Transaction[]
  /** Same across all years – used for who-owes-whom balances. */
  allActuals: Transaction[]
  allSettlements: Settlement[]
  saving: boolean
  error: string | null
  clearError(): void
  saveTransaction(tx: Draft<Transaction>, previous?: Transaction): Promise<boolean>
  deleteTransaction(tx: Transaction): Promise<boolean>
  /** Edits or deletes several one-off entries in ONE save (every affected month together, or nothing). */
  bulkUpdate(entries: Transaction[], action: BulkAction): Promise<boolean>
  saveSettlement(s: Draft<Settlement>): Promise<boolean>
  /** Creates/updates a series in the plan of `fy` (default: selected FY). */
  savePlanItem<K extends PlanKey>(key: K, item: Draft<PlanItem<K>>, fy?: number): Promise<boolean>
  deletePlanItem(key: PlanKey, id: string): Promise<boolean>
  // Outlook-style occurrence operations
  editOccurrence(entry: ScheduledEntry, change: OccurrenceException | null): Promise<boolean>
  editFollowing(entry: ScheduledEntry, patch: SeriesPatch): Promise<boolean>
  /** "This & following" by series id from `originalDate` (for series without occurrences, e.g. spending money). Selected FY. */
  splitSeries(kind: SeriesKind, itemId: string, originalDate: string, patch: SeriesPatch): Promise<boolean>
  editSeries(entry: ScheduledEntry, patch: SeriesPatch): Promise<boolean>
  deleteFollowing(entry: ScheduledEntry): Promise<boolean>
  deleteWholeSeries(entry: ScheduledEntry): Promise<boolean>
  /** Stops a series after `lastDate` (inclusive). */
  endSeries(kind: SeriesKind, itemId: string, fy: number, lastDate: string): Promise<boolean>
  /** Series from last FY that continue into the selected FY but aren't in its plan yet. */
  ongoing: Array<{ kind: SeriesKind; item: SeriesItem }>
  carryOverPrevious(): Promise<boolean>
  /** Moves every transaction & series from `fromIds` to `toId`, then archives the old categories. */
  mergeCategories(fromIds: string[], toId: string): Promise<boolean>
  /**
   * Saves a loan and keeps its repayments in the current FY plan as linked regular expenses (one atomic save).
   * `adoptIds`: existing expenses to use as this loan's repayments.
   */
  saveLoan(loan: Loan, adoptIds?: string[]): Promise<boolean>
  /** Loans whose counted repayments in the selected FY need fixing (double-ups, gaps, dates, category) – with a preview. */
  repaymentIssues: RepaymentIssue[]
  /** Normalises a loan's repayments in a FY plan (default: selected) counting from `from` (merges left-over series, removes double-ups). */
  repairLoanRepayments(loanId: string, from: string, fy?: number): Promise<boolean>
  /** Problems found in the data (all years), each explained and mostly fixable in one tap. */
  health: HealthIssue[]
  applyHealthFix(fix: HealthFix): Promise<boolean>
  /** First and last day of the selected financial year. */
  range: { start: string; end: string }
  /** Estimated money in each (non-archived) account today; goal balances (opening + saved this FY). Computed once per change. */
  balances: Map<string, number>
  goalBalances: Map<string, number>
  /** Totals over the accounts/goals passing `visible` (default: all), using the precomputed balances. */
  accountsSummary(visible?: { account?: (a: Account) => boolean; goal?: (g: Bucket) => boolean }): AccountsSummary
  updateHousehold(mutate: (h: HouseholdDoc) => HouseholdDoc): Promise<boolean>
  /** Monthly limits per category for the selected FY. */
  saveCategoryBudgets(budgets: Record<string, number>): Promise<boolean>
  snapshots: SnapshotsDoc | null
  /** Records this month's balances for net worth over time (done automatically about weekly). */
  recordSnapshot(): Promise<boolean>
  /** Split % and who-owes-whom are tracked (household setting). */
  splitsOn: boolean
  exportAll(): Record<string, unknown>
}

const BudgetContext = createContext<BudgetApi | null>(null)

const MORTGAGE_CATEGORY = {
  id: 'cat-mortgage',
  name: 'Mortgage repayments',
  group: 'Housing',
  kind: 'expense' as const,
  colour: '#6366f1',
  archived: false,
}

const emptyLedger = (month: YearMonth): LedgerDoc => ({ schemaVersion: SCHEMA_VERSION, month, transactions: [], settlements: [] })

interface Loaded {
  household: HouseholdDoc
  plans: Record<number, PlanDoc>
  ledgers: Record<YearMonth, LedgerDoc | undefined>
  snapshots: SnapshotsDoc | null
  fy: number
}

export function BudgetProvider({ children }: { children: ReactNode }) {
  const session = useUnlocked()
  const { setAutoLockMinutes } = useSession()
  const { backend, slotId } = session
  const today = todayISO()

  const [fy, setFyState] = useState<number | null>(null)
  const [data, setData] = useState<Loaded | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [scope, setScopeState] = useState<Scope>(() => loadPrefs().scope ?? { kind: 'household' })
  const [filters, setFiltersState] = useState<Partial<Filters> | undefined>(() => loadPrefs().filters)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        setLoadError(null)
        // One listing request; only files changed since this device last loaded them are downloaded.
        await backend.sync?.()
        const household = await backend.read(docPath.household, householdDocSchema)
        if (!household) throw new Error('Household data not found on the data branch')
        const year = fy ?? fyOf(today, household.settings.fyStartMonth)
        // All plans and ledger months are loaded: scheduled series and balances span financial years.
        const [planPaths, ledgerPaths] = await Promise.all([backend.list('plans'), backend.list('ledger')])
        const [planDocs, ledgerDocs, snapshots] = await Promise.all([
          Promise.all(planPaths.map((p) => backend.read(p, planDocSchema))),
          Promise.all(ledgerPaths.map((p) => backend.read(p, ledgerDocSchema))),
          backend.read(docPath.snapshots, snapshotsDocSchema).catch(() => null),
        ])
        if (cancelled) return
        const plans: Record<number, PlanDoc> = {}
        for (const doc of planDocs) if (doc) plans[doc.fy] = doc
        const ledgers: Record<YearMonth, LedgerDoc | undefined> = {}
        for (const doc of ledgerDocs) if (doc) ledgers[doc.month] = doc
        setData({ household, plans, ledgers, snapshots, fy: year })
        if (fy === null) setFyState(year)
        setAutoLockMinutes(household.settings.autoLockMinutes)
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [backend, fy, today, setAutoLockMinutes, reloadKey])

  const me = data?.household.people.find((p) => p.slotId === slotId)
  const actor = me?.id ?? 'unknown'

  const run = useCallback(async (work: () => Promise<void>): Promise<boolean> => {
    setSaving(true)
    setError(null)
    try {
      await work()
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return false
    } finally {
      setSaving(false)
    }
  }, [])

  const updateLedger = useCallback(
    async (month: YearMonth, mutate: (l: LedgerDoc) => LedgerDoc) => {
      const next = await backend.update(docPath.ledger(month), ledgerDocSchema, (cur) => mutate(cur ?? emptyLedger(month)))
      setData((d) => (d ? { ...d, ledgers: { ...d.ledgers, [month]: next } } : d))
    },
    [backend],
  )

  const updatePlan = useCallback(
    async (year: number, mutate: (p: PlanDoc) => PlanDoc) => {
      const next = await backend.update(docPath.plan(year), planDocSchema, (cur) => mutate(cur ?? createPlan(year)))
      setData((d) => (d ? { ...d, plans: { ...d.plans, [year]: next } } : d))
    },
    [backend],
  )

  // Heavy derived data – recomputed only when the data, date, person or filters change (not on every save or error).
  const derived = useMemo(() => {
    if (!data) return null
    const { household } = data
    const fyStartMonth = household.settings.fyStartMonth
    const months = fyMonths(data.fy, fyStartMonth)
    const range = fyRange(data.fy, fyStartMonth)
    const plan = data.plans[data.fy] ?? createPlan(data.fy)
    const allLedgers = Object.values(data.ledgers).filter((l): l is LedgerDoc => !!l)
    const fyLedgers = months.map((m) => data.ledgers[m]).filter((l): l is LedgerDoc => !!l)
    const allRecorded = allLedgers.flatMap((l) => l.transactions)
    // Legacy: a recorded transaction linked to a planned occurrence replaces the assumed one.
    const linked = new Set(allRecorded.filter((t) => t.recurringId).map((t) => linkKey(t.recurringId!, t.date)))
    const assumedUpToToday = (p: PlanDoc) =>
      scheduledEntries(p, household, '0000-01-01', today, { linked }).map((e) => e.tx)

    const transactions = fyLedgers.flatMap((l) => l.transactions)
    const scheduled = scheduledEntries(plan, household, range.start, range.end, { includeSkipped: true, linked })
    const actuals = [...transactions, ...scheduled.filter((e) => !e.skipped && e.date <= today).map((e) => e.tx)]
    const allActuals = [...allRecorded, ...Object.values(data.plans).flatMap(assumedUpToToday)]

    const ctx = buildSplitContext(household, plan, data.fy)
    const validScope: Scope =
      scope.kind === 'person' && !household.people.some((p) => p.id === scope.personId) ? { kind: 'household' } : scope
    const splitsOn = household.settings.trackSplits !== false
    const validFilters = cleanFilters(filters, household)
    const filtering = isFiltering(validFilters)
    const matches = (t: Transaction) => !filtering || matchesTransaction(t, validFilters, household)
    const filtered = filtering
      ? {
          plan: filterPlan(plan, validFilters, household),
          transactions: transactions.filter(matches),
          scheduled: scheduled.filter((e) => matches(e.tx)),
          actuals: actuals.filter(matches),
        }
      : { plan, transactions, scheduled, actuals }
    const balances = new Map(household.accounts.filter((a) => !a.archived).map((a) => [a.id, accountMoney(a, household, allActuals, today)]))
    const goalBalances = new Map(household.buckets.map((g) => [g.id, goalBalance(g, actuals)]))
    const issues = repaymentIssues(household, data.plans, plan, range, today)
    const health = checkHealth(household, data.plans, data.ledgers, today)
    return {
      household, fyStartMonth, months, range, plan, allLedgers, fyLedgers, transactions, scheduled, actuals, allActuals, ctx,
      validScope, splitsOn, validFilters, filtering, matches, filtered, balances, goalBalances, issues, health,
    }
  }, [data, today, scope, filters])

  const api = useMemo<BudgetApi | null>(() => {
    if (!data || !derived) return null
    const {
      household, fyStartMonth, months, range, plan, allLedgers, fyLedgers, transactions, scheduled, actuals, allActuals, ctx,
      validScope, splitsOn, validFilters, filtering, matches, filtered,
    } = derived
    const touch = () => ({ actor, now: nowISO() })
    const freezeIfPaidByPerson = <T extends { ownership: Transaction['ownership']; paidBy?: string }>(item: T): T =>
      item.paidBy && item.paidBy !== 'joint' ? { ...item, ownership: freezeOwnership(item.ownership, ctx) } : item

    const repairLoan = (loanId: string, chosenFrom: string, fyArg?: number) =>
      run(async () => {
        const fy = fyArg ?? data.fy
        const range = fyRange(fy, fyStartMonth)
        const original = household.loans.find((l) => l.id === loanId)
        if (!original) throw new Error('Loan not found')
        const loan: Loan = { ...original, categoryId: original.categoryId ?? MORTGAGE_CATEGORY.id, countRepaymentsFrom: chosenFrom }
        const from = chosenFrom > range.start ? chosenFrom : range.start
        let seriesId = loan.repaymentSeriesId
        const t = touch()
        const [p, hh] = await backend.updateMany(
          [
            op(docPath.plan(fy), planDocSchema, (cur) => {
              const current = cur ?? createPlan(fy)
              const plans = { ...data.plans, [fy]: current }
              const adopt = repaymentCandidates(loan, household, plans, current)
              const res = normaliseRepayments({ plan: current, plans, loan, range, from, today, adopt, newId, t })
              seriesId = res.seriesId ?? seriesId
              return res.plan
            }),
            op(docPath.household, householdDocSchema, (cur) => {
              if (!cur) throw new Error('Household data not found')
              const categories = cur.categories.some((c) => c.id === MORTGAGE_CATEGORY.id) ? cur.categories : [...cur.categories, MORTGAGE_CATEGORY]
              return { ...cur, categories, loans: upsertById(cur.loans, { ...loan, repaymentSeriesId: seriesId }) }
            }),
          ],
          `Fix repayments for loan ${loanId}`,
        )
        setData((d) => (d ? { ...d, household: hh, plans: { ...d.plans, [fy]: p } } : d))
      })

    return {
      household,
      plan,
      plans: data.plans,
      ledgers: data.ledgers,
      fy: data.fy,
      setFy: (y) => {
        setData(null)
        setFyState(y)
      },
      months,
      today,
      scope: validScope,
      setScope: (s) => {
        setScopeState(s)
        savePrefs({ scope: s })
      },
      filters: validFilters,
      setFilters: (f) => {
        setFiltersState(f)
        savePrefs({ filters: f })
      },
      filtering,
      filtered,
      matchesFilters: matches,
      accountVisible: (a) => accountVisible(a, validFilters, validScope, splitsOn),
      goalVisible: (g) => goalVisible(g, validFilters, validScope, splitsOn),
      ctx,
      me,
      transactions,
      settlements: fyLedgers.flatMap((l) => l.settlements),
      scheduled,
      actuals,
      allActuals,
      allSettlements: allLedgers.flatMap((l) => l.settlements),
      saving,
      error,
      clearError: () => setError(null),

      saveTransaction: (draft, previous) =>
        run(async () => {
          const tx = stamp<Transaction>({ ...draft, ownership: freezeOwnership(draft.ownership, ctx) }, actor)
          const month = monthOf(tx.date)
          // Write the new month before removing from the old one: a failure in between leaves a duplicate, never a loss.
          await updateLedger(month, (l) => ({
            ...l,
            transactions: upsertById(l.transactions, tx).sort((a, b) => a.date.localeCompare(b.date)),
          }))
          if (previous && monthOf(previous.date) !== month) {
            await updateLedger(monthOf(previous.date), (l) => ({ ...l, transactions: removeById(l.transactions, previous.id) }))
          }
        }),

      bulkUpdate: (entries, action) =>
        run(async () => {
          const groups = byMonth(entries)
          const ops = [...groups].map(([month, list]) => {
            const ids = new Set(list.map((t) => t.id))
            return op(docPath.ledger(month), ledgerDocSchema, (cur) => {
              const l = cur ?? emptyLedger(month)
              return {
                ...l,
                transactions:
                  action.type === 'delete'
                    ? l.transactions.filter((t) => !ids.has(t.id))
                    : l.transactions.map((t) =>
                        ids.has(t.id) ? stamp<Transaction>(applyBulkPatch(t, action.patch, household.categories), actor) : t,
                      ),
              }
            })
          })
          if (ops.length === 0) return
          const docs = await backend.updateMany(ops, `Bulk ${action.type} of ${entries.length} entries`)
          setData((d) => (d ? { ...d, ledgers: { ...d.ledgers, ...Object.fromEntries([...groups.keys()].map((m, i) => [m, docs[i] as LedgerDoc])) } } : d))
        }),
      deleteTransaction: (tx) =>
        run(() => updateLedger(monthOf(tx.date), (l) => ({ ...l, transactions: removeById(l.transactions, tx.id) }))),

      saveSettlement: (draft) =>
        run(() => {
          const s = stamp<Settlement>(draft, actor)
          return updateLedger(monthOf(s.date), (l) => ({ ...l, settlements: upsertById(l.settlements, s) }))
        }),

      savePlanItem: (key, draft, year = data.fy) =>
        run(() => {
          let item = stamp(draft as Draft<PlanItem<typeof key>>, actor) as PlanItem<typeof key>
          if (key === 'recurring' || key === 'allocations') item = freezeIfPaidByPerson(item as PlanItem<'recurring'>) as PlanItem<typeof key>
          return updatePlan(year, (p) => ({ ...p, [key]: upsertById(p[key] as Array<{ id: string }>, item) }))
        }),

      deletePlanItem: (key, id) =>
        run(() => updatePlan(data.fy, (p) => ({ ...p, [key]: removeById(p[key] as Array<{ id: string }>, id) }))),

      editOccurrence: (e, change) =>
        run(() => updatePlan(e.fy, (p) => setOccurrenceException(p, e.kind, e.itemId, e.originalDate, change, touch()))),
      editFollowing: (e, patch) =>
        run(() => updatePlan(e.fy, (p) => splitSeriesAt(p, e.kind, e.itemId, e.originalDate, patch, newId(), touch()))),
      splitSeries: (kind, itemId, originalDate, patch) =>
        run(() => updatePlan(data.fy, (p) => splitSeriesAt(p, kind, itemId, originalDate, patch, newId(), touch()))),
      editSeries: (e, patch) => run(() => updatePlan(e.fy, (p) => updateSeries(p, e.kind, e.itemId, patch, touch()))),
      deleteFollowing: (e) => run(() => updatePlan(e.fy, (p) => endSeriesBefore(p, e.kind, e.itemId, e.originalDate, touch()))),
      deleteWholeSeries: (e) => run(() => updatePlan(e.fy, (p) => deleteSeries(p, e.kind, e.itemId))),
      endSeries: (kind, itemId, year, lastDate) => run(() => updatePlan(year, (p) => endSeriesOn(p, kind, itemId, lastDate, touch()))),

      ongoing: data.plans[data.fy - 1] ? ongoingSeries(data.plans[data.fy - 1], data.plans[data.fy], range.start) : [],
      carryOverPrevious: () =>
        run(async () => {
          const previous = data.plans[data.fy - 1]
          if (!previous) throw new Error('There is no previous financial year plan')
          await updatePlan(data.fy, (cur) => carryOver(previous, cur, range.start, newId, touch()))
        }),

      mergeCategories: (fromIds, toId) =>
        run(async () => {
          const from = new Set(fromIds.filter((id) => id !== toId))
          if (from.size === 0) return
          const swap = <T extends { categoryId?: string }>(x: T): T => (x.categoryId && from.has(x.categoryId) ? { ...x, categoryId: toId } : x)
          const ledgerOps = Object.entries(data.ledgers)
            .filter(([, l]) => l?.transactions.some((t) => t.categoryId && from.has(t.categoryId)))
            .map(([month]) => op(docPath.ledger(month), ledgerDocSchema, (l) => (l ? { ...l, transactions: l.transactions.map(swap) } : emptyLedger(month))))
          const planOps = Object.values(data.plans)
            .filter((p) => [...p.incomes, ...p.recurring].some((x) => x.categoryId && from.has(x.categoryId)))
            .map((p) =>
              op(docPath.plan(p.fy), planDocSchema, (cur) => {
                const c = cur ?? p
                return { ...c, incomes: c.incomes.map(swap), recurring: c.recurring.map(swap) }
              }),
            )
          const householdOp = op(docPath.household, householdDocSchema, (cur) => {
            if (!cur) throw new Error('Household data not found')
            return { ...cur, categories: cur.categories.map((c) => (from.has(c.id) ? { ...c, archived: true } : c)), loans: cur.loans.map(swap) }
          })
          // One commit: every entry, regular item and loan moves together or nothing does.
          const results = await backend.updateMany([...ledgerOps, ...planOps, householdOp] as const, 'Merge categories')
          const docs = results as unknown[]
          setData((d) => {
            if (!d) return d
            const ledgers = { ...d.ledgers }
            ledgerOps.forEach((o, i) => (ledgers[o.path.replace('ledger/', '')] = docs[i] as LedgerDoc))
            const plans = { ...d.plans }
            planOps.forEach((_, i) => {
              const doc = docs[ledgerOps.length + i] as PlanDoc
              plans[doc.fy] = doc
            })
            return { ...d, ledgers, plans, household: docs[docs.length - 1] as HouseholdDoc }
          })
        }),

      saveLoan: (input, adoptIds = []) =>
        run(async () => {
          const loan: Loan = { ...input, categoryId: input.categoryId ?? MORTGAGE_CATEGORY.id }
          const withCategory = (h: HouseholdDoc) =>
            h.categories.some((c) => c.id === MORTGAGE_CATEGORY.id) ? h.categories : [...h.categories, MORTGAGE_CATEGORY]
          const currentFy = fyOf(today, fyStartMonth)
          const fy = fyRange(currentFy, fyStartMonth)
          const from = loan.countRepaymentsFrom && loan.countRepaymentsFrom > fy.start ? loan.countRepaymentsFrom : fy.start
          const t = touch()
          let seriesId = loan.repaymentSeriesId
          const planOp = op(docPath.plan(currentFy), planDocSchema, (cur) => {
            const p = cur ?? createPlan(currentFy)
            const plans = { ...data.plans, [currentFy]: p }
            const hh = { ...household, loans: upsertById(household.loans, loan) }
            const adopt = [...repaymentCandidates(loan, hh, plans, p), ...p.recurring.filter((r) => adoptIds.includes(r.id))]
            const res = normaliseRepayments({ plan: p, plans, loan, range: fy, from, today, adopt, applyLoanDetails: true, newId, t })
            seriesId = res.seriesId ?? seriesId
            return res.plan
          })
          const householdOp = op(docPath.household, householdDocSchema, (cur) => {
            if (!cur) throw new Error('Household data not found')
            return { ...cur, categories: withCategory(cur), loans: upsertById(cur.loans, { ...loan, repaymentSeriesId: seriesId }) }
          })
          if (loan.countRepayments && !loan.archived) {
            const [p, hh] = await backend.updateMany([planOp, householdOp], `Update loan ${loan.id}`)
            setData((d) => (d ? { ...d, household: hh, plans: { ...d.plans, [currentFy]: p } } : d))
          } else {
            const [hh] = await backend.updateMany([householdOp])
            setData((d) => (d ? { ...d, household: hh } : d))
          }
        }),

      repaymentIssues: derived.issues,
      balances: derived.balances,
      goalBalances: derived.goalBalances,
      accountsSummary: (visible) =>
        summariseAccounts(household, actuals, allActuals, today, visible, { balances: derived.balances, goals: derived.goalBalances }),
      repairLoanRepayments: repairLoan,
      range,
      health: derived.health,
      applyHealthFix: async (fix) => {
        if (fix.type === 'loan') return repairLoan(fix.loanId, fix.from, fix.fy)
        return run(() =>
          updatePlan(fix.fy, (p) => {
            if (fix.type === 'remove-series') return deleteSeries(p, fix.kind, fix.itemId)
            const drop = new Set(fix.dates)
            const clean = <T extends { id: string; exceptions?: Record<string, unknown> }>(i: T): T =>
              i.id === fix.itemId && i.exceptions ? { ...i, exceptions: Object.fromEntries(Object.entries(i.exceptions).filter(([d]) => !drop.has(d))) } : i
            return { ...p, [fix.kind]: (p[fix.kind] as Array<{ id: string; exceptions?: Record<string, unknown> }>).map(clean) }
          }),
        )
      },

      updateHousehold: (mutate) =>
        run(async () => {
          const next = await backend.update(docPath.household, householdDocSchema, (cur) => {
            if (!cur) throw new Error('Household data not found')
            return mutate(cur)
          })
          setData((d) => (d ? { ...d, household: next } : d))
          setAutoLockMinutes(next.settings.autoLockMinutes)
        }),

      saveCategoryBudgets: (budgets) =>
        run(() =>
          updatePlan(data.fy, (p) => ({
            ...p,
            categoryBudgets: Object.fromEntries(Object.entries(budgets).filter(([, v]) => v > 0)),
          })),
        ),

      snapshots: data.snapshots,
      recordSnapshot: () =>
        run(async () => {
          const snap = takeSnapshot(household, allActuals, today, nowISO())
          const next = await backend.update(docPath.snapshots, snapshotsDocSchema, (cur) => withSnapshot(cur, monthOf(today), snap))
          setData((d) => (d ? { ...d, snapshots: next } : d))
        }),
      splitsOn,

      exportAll: () => ({
        exportedAt: new Date().toISOString(),
        household,
        plans: Object.values(data.plans),
        ledgers: allLedgers,
        snapshots: data.snapshots,
      }),
    }
  }, [data, derived, today, me, saving, error, run, actor, updateLedger, updatePlan, backend, setAutoLockMinutes])

  // Record a net-worth snapshot about once a week (silently; failures are ignored).
  const autoRecorded = useRef(false)
  useEffect(() => {
    if (!api || autoRecorded.current || !shouldRecord(api.snapshots, today)) return
    autoRecorded.current = true
    const snap = takeSnapshot(api.household, api.allActuals, today, nowISO())
    backend
      .update(docPath.snapshots, snapshotsDocSchema, (cur) => withSnapshot(cur, monthOf(today), snap))
      .then((next) => setData((d) => (d ? { ...d, snapshots: next } : d)))
      .catch(() => undefined)
  }, [api, backend, today])

  if (loadError)
    return (
      <div className="center-screen">
        <div className="card stack" style={{ maxWidth: 480 }}>
          <h2>Couldn’t load your data</h2>
          <div className="alert alert-error">{loadError}</div>
          <button className="btn" onClick={() => setReloadKey((k) => k + 1)}>
            Retry
          </button>
        </div>
      </div>
    )
  if (!api)
    return (
      <div className="center-screen">
        <span className="row muted">
          <span className="spinner" /> Decrypting your budget…
        </span>
      </div>
    )
  return <BudgetContext.Provider value={api}>{children}</BudgetContext.Provider>
}

export function useBudget(): BudgetApi {
  const ctx = useContext(BudgetContext)
  if (!ctx) throw new Error('useBudget must be used inside BudgetProvider')
  return ctx
}
