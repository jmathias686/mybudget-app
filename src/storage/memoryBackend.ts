import type { ZodType } from 'zod'
import type { Backend } from './backend'

/** In-memory backend for demo mode and tests. Nothing is persisted. */
export class MemoryBackend implements Backend {
  readonly kind = 'memory' as const
  readonly #docs = new Map<string, unknown>()

  constructor(seed: Record<string, unknown> = {}) {
    for (const [path, doc] of Object.entries(seed)) this.#docs.set(path, structuredClone(doc))
  }

  async read<T>(path: string, schema: ZodType<T>): Promise<T | null> {
    const doc = this.#docs.get(path)
    return doc === undefined ? null : schema.parse(structuredClone(doc))
  }

  async list(dir: string): Promise<string[]> {
    return [...this.#docs.keys()].filter((k) => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes('/'))
  }

  async update<T>(path: string, schema: ZodType<T>, mutate: (current: T | null) => T): Promise<T> {
    const next = schema.parse(mutate(await this.read(path, schema)))
    this.#docs.set(path, structuredClone(next))
    return next
  }
}
