import type { ZodType } from 'zod'
import { decryptJson, encryptJson, envelopeSchema, fileAad } from '../crypto/aead'
import type { AnyOp, Backend, OpResults, UpdateOp } from './backend'
import type { CachedFile, CipherCache } from './cipherCache'
import { ConflictError, GitHubError, type Head, type RemoteFile } from './github'

const MAX_RETRIES = 3
const ENC_SUFFIX = '.enc.json'

export const encryptedFilePath = (path: string) => `${path}${ENC_SUFFIX}`

/** The subset of GitHubClient used here (keeps the backend testable with an in-memory fake). */
export interface FileStore {
  getFile(path: string): Promise<RemoteFile | null>
  putFile(path: string, text: string, sha: string | undefined, message: string): Promise<string>
  getSha(path: string): Promise<string | null>
  listDir(path: string): Promise<string[]>
  getHead(): Promise<Head>
  listTree(treeSha: string): Promise<Map<string, string>>
  getBlob(sha: string): Promise<string>
  commitFiles(head: Head, files: Array<{ path: string; text: string }>, message: string): Promise<Record<string, string>>
}

/**
 * Reads/writes AES-GCM encrypted JSON documents on the GitHub data branch.
 *
 * `sync()` lists the whole branch in one request and downloads only files whose blob sha isn't already in the local
 * ciphertext cache; reads are then served from memory. Writes use the Contents API (one file) or a single Git commit
 * (`updateMany`, several files atomically). Both use optimistic concurrency and re-apply the change on a conflict.
 */
export class EncryptedBackend implements Backend {
  readonly kind = 'github' as const
  readonly #gh: FileStore
  readonly #dek: CryptoKey
  readonly #householdId: string
  readonly #kid: string
  readonly #store: CipherCache | undefined
  /** Decrypted documents with the blob sha they came from. */
  readonly #cache = new Map<string, { sha: string | null; doc: unknown }>()
  /** Encrypted file text by file path (only the version with that sha). */
  readonly #texts = new Map<string, CachedFile>()
  /** File path → blob sha from the last sync (null = not synced: fall back to per-file requests). */
  #tree: Map<string, string> | null = null
  #offline = false

  constructor(gh: FileStore, dek: CryptoKey, householdId: string, kid: string, store?: CipherCache) {
    this.#gh = gh
    this.#dek = dek
    this.#householdId = householdId
    this.#kid = kid
    this.#store = store
  }

  get offline(): boolean {
    return this.#offline
  }

  #key(file: string) {
    return `${this.#householdId}/${file}`
  }

  async #remember(file: string, entry: CachedFile) {
    this.#texts.set(file, entry)
    this.#tree?.set(file, entry.sha)
    await this.#store?.put(this.#key(file), entry)
  }

  async #textFor(file: string, sha: string): Promise<string> {
    const known = this.#texts.get(file)
    if (known?.sha === sha) return known.text
    const cached = await this.#store?.get(this.#key(file))
    if (cached?.sha === sha) {
      this.#texts.set(file, cached)
      return cached.text
    }
    if (this.#offline) throw new GitHubError(0, 'This file isn’t available offline')
    const text = await this.#gh.getBlob(sha)
    await this.#remember(file, { sha, text })
    return text
  }

  async #decrypt<T>(path: string, schema: ZodType<T>, text: string): Promise<T> {
    const envelope = envelopeSchema.parse(JSON.parse(text))
    return schema.parse(await decryptJson(this.#dek, envelope, fileAad(this.#householdId, path)))
  }

  async sync(): Promise<void> {
    let tree: Map<string, string>
    try {
      const head = await this.#gh.getHead()
      tree = await this.#gh.listTree(head.tree)
      this.#offline = false
    } catch (err) {
      // No connection: use the last listing and cached files (read-only).
      const saved = err instanceof GitHubError && err.status === 0 ? await this.#store?.getTree(this.#householdId) : undefined
      if (!saved) throw err
      tree = new Map(Object.entries(saved))
      this.#offline = true
    }
    const files = new Map([...tree].filter(([p]) => p.endsWith(ENC_SUFFIX)))
    if (!this.#offline) await Promise.all([...files].map(([file, sha]) => this.#textFor(file, sha)))
    this.#tree = files
    for (const [path, entry] of this.#cache) if ((files.get(encryptedFilePath(path)) ?? null) !== entry.sha) this.#cache.delete(path)
    if (!this.#offline) await this.#store?.putTree(this.#householdId, Object.fromEntries(files))
  }

  /** Current version of a document: from the synced snapshot, or straight from GitHub when `fresh` (after a conflict). */
  async #fetch<T>(path: string, schema: ZodType<T>, fresh = false): Promise<{ sha: string | null; doc: T | null }> {
    const file = encryptedFilePath(path)
    if (this.#tree && !fresh) {
      const sha = this.#tree.get(file) ?? null
      const cached = this.#cache.get(path)
      if (cached && cached.sha === sha) return cached as { sha: string | null; doc: T | null }
      const doc = sha === null ? null : await this.#decrypt(path, schema, await this.#textFor(file, sha))
      this.#cache.set(path, { sha, doc })
      return { sha, doc }
    }
    const remote = await this.#gh.getFile(file)
    if (!remote) {
      this.#cache.set(path, { sha: null, doc: null })
      this.#tree?.delete(file)
      return { sha: null, doc: null }
    }
    await this.#remember(file, remote)
    const doc = await this.#decrypt(path, schema, remote.text)
    this.#cache.set(path, { sha: remote.sha, doc })
    return { sha: remote.sha, doc }
  }

  async #encrypt(path: string, doc: unknown): Promise<string> {
    const envelope = await encryptJson(this.#dek, this.#kid, doc, fileAad(this.#householdId, path))
    return `${JSON.stringify(envelope)}\n`
  }

  #assertOnline() {
    if (this.#offline) throw new GitHubError(0, 'You’re offline – changes can’t be saved until you reconnect')
  }

  async read<T>(path: string, schema: ZodType<T>): Promise<T | null> {
    return (await this.#fetch(path, schema)).doc
  }

  async list(dir: string): Promise<string[]> {
    const names = this.#tree
      ? [...this.#tree.keys()].filter((k) => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes('/')).map((k) => k.slice(dir.length + 1))
      : await this.#gh.listDir(dir)
    return names.filter((n) => n.endsWith(ENC_SUFFIX)).map((n) => `${dir}/${n.slice(0, -ENC_SUFFIX.length)}`)
  }

  async update<T>(path: string, schema: ZodType<T>, mutate: (current: T | null) => T): Promise<T> {
    this.#assertOnline()
    let state = (this.#cache.get(path) as { sha: string | null; doc: T | null } | undefined) ?? (await this.#fetch(path, schema))
    for (let attempt = 0; ; attempt++) {
      const next = schema.parse(mutate(state.doc === null ? null : structuredClone(state.doc)))
      const text = await this.#encrypt(path, next)
      try {
        const sha = await this.#gh.putFile(encryptedFilePath(path), text, state.sha ?? undefined, `Update ${path}`)
        await this.#remember(encryptedFilePath(path), { sha, text })
        this.#cache.set(path, { sha, doc: next })
        return next
      } catch (err) {
        if (!(err instanceof ConflictError) || attempt >= MAX_RETRIES) throw err
        state = await this.#fetch(path, schema, true)
      }
    }
  }

  async updateMany<const Ops extends readonly AnyOp[]>(ops: Ops, message?: string): Promise<OpResults<Ops>> {
    this.#assertOnline()
    const list = ops as unknown as readonly UpdateOp<unknown>[]
    const paths = [...new Set(list.map((o) => o.path))]
    for (let attempt = 0; ; attempt++) {
      const head = await this.#gh.getHead()
      const tree = await this.#gh.listTree(head.tree)
      const current = new Map<string, { sha: string | null; doc: unknown }>()
      await Promise.all(
        paths.map(async (path) => {
          const file = encryptedFilePath(path)
          const sha = tree.get(file) ?? null
          const cached = this.#cache.get(path)
          if (cached && cached.sha === sha) return current.set(path, cached)
          const schema = list.find((o) => o.path === path)!.schema
          current.set(path, { sha, doc: sha === null ? null : await this.#decrypt(path, schema, await this.#textFor(file, sha)) })
        }),
      )
      const staged = new Map([...current].map(([p, s]) => [p, s.doc]))
      const results = list.map((o) => {
        const prev = staged.get(o.path)
        const next = o.schema.parse(o.mutate(prev === null || prev === undefined ? null : structuredClone(prev)))
        staged.set(o.path, next)
        return next
      })
      const files = await Promise.all(paths.map(async (path) => ({ path: encryptedFilePath(path), text: await this.#encrypt(path, staged.get(path)) })))
      try {
        const shas = await this.#gh.commitFiles(head, files, message ?? `Update ${paths.join(', ')}`)
        for (const f of files) await this.#remember(f.path, { sha: shas[f.path], text: f.text })
        for (const path of paths) this.#cache.set(path, { sha: shas[encryptedFilePath(path)], doc: staged.get(path) })
        return results as OpResults<Ops>
      } catch (err) {
        if (!(err instanceof ConflictError) || attempt >= MAX_RETRIES) throw err
      }
    }
  }

  /** Writes a document regardless of what exists remotely (used by first-time setup). */
  async overwrite<T>(path: string, schema: ZodType<T>, doc: T): Promise<void> {
    const parsed = schema.parse(doc)
    const file = encryptedFilePath(path)
    const sha = await this.#gh.getSha(file)
    const text = await this.#encrypt(path, parsed)
    const newSha = await this.#gh.putFile(file, text, sha ?? undefined, `Update ${path}`)
    await this.#remember(file, { sha: newSha, text })
    this.#cache.set(path, { sha: newSha, doc: parsed })
  }
}
