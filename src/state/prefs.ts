import type { Filters } from '../domain/filters'
import type { Scope } from '../domain/splits'

/** Non-sensitive UI preferences only – never financial data or secrets. */
/** Dashboard widgets: display order and the ones switched off (per device). */
export interface DashboardLayout {
  order: string[]
  hidden: string[]
}

interface Prefs {
  lastUsername?: string
  scope?: Scope
  /** Account / category / goal filters (ids only). */
  filters?: Filters
  /** Transactions page: include recurring occurrences (default: one-off entries only). */
  includeRecurring?: boolean
  transactionsView?: 'list' | 'calendar'
  dashboard?: DashboardLayout
}

const KEY = 'mybudget:prefs'

export function loadPrefs(): Prefs {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Prefs
  } catch {
    return {}
  }
}

export function savePrefs(patch: Partial<Prefs>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...loadPrefs(), ...patch }))
  } catch {
    // storage may be unavailable (private mode) – preferences are optional
  }
}
