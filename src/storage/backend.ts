import type { ZodType } from 'zod'

/** Storage abstraction used by the UI. Paths are logical (e.g. `ledger/2026-07`). */
export interface Backend {
  readonly kind: 'github' | 'memory'
  read<T>(path: string, schema: ZodType<T>): Promise<T | null>
  /** Logical paths of the documents directly under `dir` (e.g. `ledger` -> `ledger/2026-07`). */
  list(dir: string): Promise<string[]>
  /**
   * Applies `mutate` to the latest version of a document and persists it.
   * On a concurrent-edit conflict the latest version is re-fetched and `mutate` is re-applied.
   */
  update<T>(path: string, schema: ZodType<T>, mutate: (current: T | null) => T): Promise<T>
}
