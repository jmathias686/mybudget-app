import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { fyMonths, fyOf, monthOf, todayISO } from '../domain/dates'
import { createPlan } from '../domain/defaults'
import { buildSplitContext } from '../domain/projections'
import { removeById, stamp, upsertById } from '../domain/records'
import {
  docPath,
  householdDocSchema,
  ledgerDocSchema,
  planDocSchema,
  SCHEMA_VERSION,
  type Audit,
  type HouseholdDoc,
  type LedgerDoc,
  type Person,
  type PlanDoc,
  type Settlement,
  type Transaction,
  type YearMonth,
} from '../domain/schema'
import { freezeOwnership, type Scope, type SplitContext } from '../domain/splits'
import { loadPrefs, savePrefs } from './prefs'
import { useSession, useUnlocked } from './session'

export type Draft<T> = Omit<T, keyof Audit> & Partial<Audit>
export type PlanKey = 'incomes' | 'recurring' | 'allocations'
type PlanItem<K extends PlanKey> = PlanDoc[K][number]

interface BudgetApi {
  household: HouseholdDoc
  plan: PlanDoc
  ledgers: Record<YearMonth, LedgerDoc | undefined>
  fy: number
  setFy(fy: number): void
  months: YearMonth[]
  today: string
  scope: Scope
  setScope(scope: Scope): void
  ctx: SplitContext
  me: Person | undefined
  /** Transactions / settlements in the selected FY. */
  transactions: Transaction[]
  settlements: Settlement[]
  /** Every recorded transaction / settlement (all years) – used for who-owes-whom balances. */
  allTransactions: Transaction[]
  allSettlements: Settlement[]
  saving: boolean
  error: string | null
  clearError(): void
  saveTransaction(tx: Draft<Transaction>, previous?: Transaction): Promise<boolean>
  deleteTransaction(tx: Transaction): Promise<boolean>
  saveSettlement(s: Draft<Settlement>): Promise<boolean>
  savePlanItem<K extends PlanKey>(key: K, item: Draft<PlanItem<K>>): Promise<boolean>
  deletePlanItem(key: PlanKey, id: string): Promise<boolean>
  updateHousehold(mutate: (h: HouseholdDoc) => HouseholdDoc): Promise<boolean>
  exportAll(): Record<string, unknown>
}

const BudgetContext = createContext<BudgetApi | null>(null)

const emptyLedger = (month: YearMonth): LedgerDoc => ({ schemaVersion: SCHEMA_VERSION, month, transactions: [], settlements: [] })

interface Loaded {
  household: HouseholdDoc
  plan: PlanDoc
  ledgers: Record<YearMonth, LedgerDoc | undefined>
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
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        setLoadError(null)
        const household = await backend.read(docPath.household, householdDocSchema)
        if (!household) throw new Error('Household data not found on the data branch')
        const year = fy ?? fyOf(today, household.settings.fyStartMonth)
        // Every existing ledger month is loaded: the FY views use their months, joint balances use all history.
        const ledgerPaths = await backend.list('ledger')
        const [plan, ...ledgerDocs] = await Promise.all([
          backend.read(docPath.plan(year), planDocSchema),
          ...ledgerPaths.map((path) => backend.read(path, ledgerDocSchema)),
        ])
        if (cancelled) return
        const ledgers: Record<YearMonth, LedgerDoc | undefined> = {}
        for (const doc of ledgerDocs as Array<LedgerDoc | null>) if (doc) ledgers[doc.month] = doc
        setData({ household, plan: (plan as PlanDoc | null) ?? createPlan(year), ledgers, fy: year })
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

  const api = useMemo<BudgetApi | null>(() => {
    if (!data) return null
    const months = fyMonths(data.fy, data.household.settings.fyStartMonth)
    const ledgerList = months.map((m) => data.ledgers[m]).filter((l): l is LedgerDoc => !!l)
    const allLedgers = Object.values(data.ledgers).filter((l): l is LedgerDoc => !!l)
    const ctx = buildSplitContext(data.household, data.plan, data.fy)
    const validScope: Scope =
      scope.kind === 'person' && !data.household.people.some((p) => p.id === scope.personId) ? { kind: 'household' } : scope
    return {
      ...data,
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
      ctx,
      me,
      transactions: ledgerList.flatMap((l) => l.transactions),
      settlements: ledgerList.flatMap((l) => l.settlements),
      allTransactions: allLedgers.flatMap((l) => l.transactions),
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

      deleteTransaction: (tx) =>
        run(() => updateLedger(monthOf(tx.date), (l) => ({ ...l, transactions: removeById(l.transactions, tx.id) }))),

      saveSettlement: (draft) =>
        run(() => {
          const s = stamp<Settlement>(draft, actor)
          return updateLedger(monthOf(s.date), (l) => ({ ...l, settlements: upsertById(l.settlements, s) }))
        }),

      savePlanItem: (key, draft) =>
        run(async () => {
          const item = stamp(draft as Draft<PlanItem<typeof key>>, actor)
          const next = await backend.update(docPath.plan(data.fy), planDocSchema, (cur) => {
            const plan = cur ?? createPlan(data.fy)
            return { ...plan, [key]: upsertById(plan[key] as Array<{ id: string }>, item) }
          })
          setData((d) => (d ? { ...d, plan: next } : d))
        }),

      deletePlanItem: (key, id) =>
        run(async () => {
          const next = await backend.update(docPath.plan(data.fy), planDocSchema, (cur) => {
            const plan = cur ?? createPlan(data.fy)
            return { ...plan, [key]: removeById(plan[key] as Array<{ id: string }>, id) }
          })
          setData((d) => (d ? { ...d, plan: next } : d))
        }),

      updateHousehold: (mutate) =>
        run(async () => {
          const next = await backend.update(docPath.household, householdDocSchema, (cur) => {
            if (!cur) throw new Error('Household data not found')
            return mutate(cur)
          })
          setData((d) => (d ? { ...d, household: next } : d))
          setAutoLockMinutes(next.settings.autoLockMinutes)
        }),

      exportAll: () => ({
        exportedAt: new Date().toISOString(),
        household: data.household,
        plan: data.plan,
        ledgers: ledgerList,
      }),
    }
  }, [data, today, scope, me, saving, error, run, actor, updateLedger, backend, setAutoLockMinutes])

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
