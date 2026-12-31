import type { ZodType } from 'zod'

/** One document change for `updateMany`. Build with `op()` so the result type is inferred. */
export interface UpdateOp<T> {
  path: string
  schema: ZodType<T>
  mutate: (current: T | null) => T
}

export type AnyOp = { path: string; schema: ZodType<unknown>; mutate: (current: never) => unknown }
export type OpResults<Ops extends readonly AnyOp[]> = { -readonly [K in keyof Ops]: Ops[K] extends UpdateOp<infer T> ? T : never }

export const op = <T>(path: string, schema: ZodType<T>, mutate: (current: T | null) => T): UpdateOp<T> => ({ path, schema, mutate })

/** Storage abstraction used by the UI. Paths are logical (e.g. `ledger/2026-07`). */
export interface Backend {
  readonly kind: 'github' | 'memory'
  /** Data came from the device's offline copy – read-only until back online. */
  readonly offline?: boolean
  read<T>(path: string, schema: ZodType<T>): Promise<T | null>
  /** Logical paths of the documents directly under `dir` (e.g. `ledger` -> `ledger/2026-07`). */
  list(dir: string): Promise<string[]>
  /**
   * Applies `mutate` to the latest version of a document and persists it.
   * On a concurrent-edit conflict the latest version is re-fetched and `mutate` is re-applied.
   */
  update<T>(path: string, schema: ZodType<T>, mutate: (current: T | null) => T): Promise<T>
  /**
   * Applies several changes as ONE save (a single commit): either every document changes or none does.
   * Ops on the same path are applied in order. Re-fetched and re-applied on a concurrent-edit conflict.
   */
  updateMany<const Ops extends readonly AnyOp[]>(ops: Ops, message?: string): Promise<OpResults<Ops>>
  /** Brings the local view up to date in as few requests as possible (optional; call before a batch of reads). */
  sync?(): Promise<void>
}
