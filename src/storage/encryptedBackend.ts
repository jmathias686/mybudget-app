import type { ZodType } from 'zod'
import { decryptJson, encryptJson, envelopeSchema, fileAad } from '../crypto/aead'
import type { Backend } from './backend'
import { ConflictError, type RemoteFile } from './github'

const MAX_RETRIES = 3
const ENC_SUFFIX = '.enc.json'

export const encryptedFilePath = (path: string) => `${path}${ENC_SUFFIX}`

/** The subset of GitHubClient used here (keeps the backend testable with an in-memory fake). */
export interface FileStore {
  getFile(path: string): Promise<RemoteFile | null>
  putFile(path: string, text: string, sha: string | undefined, message: string): Promise<string>
  getSha(path: string): Promise<string | null>
  listDir(path: string): Promise<string[]>
}


/** Reads/writes AES-GCM encrypted JSON documents on the GitHub data branch. */
export class EncryptedBackend implements Backend {
  readonly kind = 'github' as const
  readonly #gh: FileStore
  readonly #dek: CryptoKey
  readonly #householdId: string
  readonly #kid: string
  readonly #cache = new Map<string, { sha: string | null; doc: unknown }>()

  constructor(gh: FileStore, dek: CryptoKey, householdId: string, kid: string) {
    this.#gh = gh
    this.#dek = dek
    this.#householdId = householdId
    this.#kid = kid
  }

  async #fetch<T>(path: string, schema: ZodType<T>): Promise<{ sha: string | null; doc: T | null }> {
    const remote = await this.#gh.getFile(encryptedFilePath(path))
    if (!remote) {
      this.#cache.set(path, { sha: null, doc: null })
      return { sha: null, doc: null }
    }
    const envelope = envelopeSchema.parse(JSON.parse(remote.text))
    const doc = schema.parse(await decryptJson(this.#dek, envelope, fileAad(this.#householdId, path)))
    this.#cache.set(path, { sha: remote.sha, doc })
    return { sha: remote.sha, doc }
  }

  async #put(path: string, doc: unknown, sha: string | null): Promise<string> {
    const envelope = await encryptJson(this.#dek, this.#kid, doc, fileAad(this.#householdId, path))
    return this.#gh.putFile(encryptedFilePath(path), `${JSON.stringify(envelope)}\n`, sha ?? undefined, `Update ${path}`)
  }

  async read<T>(path: string, schema: ZodType<T>): Promise<T | null> {
    return (await this.#fetch(path, schema)).doc
  }

  async list(dir: string): Promise<string[]> {
    const names = await this.#gh.listDir(dir)
    return names.filter((n) => n.endsWith(ENC_SUFFIX)).map((n) => `${dir}/${n.slice(0, -ENC_SUFFIX.length)}`)
  }

  async update<T>(path: string, schema: ZodType<T>, mutate: (current: T | null) => T): Promise<T> {
    let state = (this.#cache.get(path) as { sha: string | null; doc: T | null } | undefined) ?? (await this.#fetch(path, schema))
    for (let attempt = 0; ; attempt++) {
      const next = schema.parse(mutate(state.doc === null ? null : structuredClone(state.doc)))
      try {
        const sha = await this.#put(path, next, state.sha)
        this.#cache.set(path, { sha, doc: next })
        return next
      } catch (err) {
        if (!(err instanceof ConflictError) || attempt >= MAX_RETRIES) throw err
        state = await this.#fetch(path, schema)
      }
    }
  }

  /** Writes a document regardless of what exists remotely (used by first-time setup). */
  async overwrite<T>(path: string, schema: ZodType<T>, doc: T): Promise<void> {
    const parsed = schema.parse(doc)
    const sha = await this.#gh.getSha(encryptedFilePath(path))
    const newSha = await this.#put(path, parsed, sha)
    this.#cache.set(path, { sha: newSha, doc: parsed })
  }
}
