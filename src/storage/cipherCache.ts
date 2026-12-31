/**
 * Local copy of the data branch's ENCRYPTED files (the same ciphertext that is public on GitHub), keyed by blob sha, so a
 * reload only downloads files that changed. Never holds decrypted data or keys. Separate database from the session store.
 */
export interface CachedFile {
  sha: string
  text: string
}

export interface CipherCache {
  get(key: string): Promise<CachedFile | undefined>
  put(key: string, file: CachedFile): Promise<void>
  /** Last known path → sha listing of the branch (used when offline). */
  getTree(householdId: string): Promise<Record<string, string> | undefined>
  putTree(householdId: string, tree: Record<string, string>): Promise<void>
  clear(): Promise<void>
}

const DB = 'mybudget-files'
const FILES = 'files'
const TREES = 'trees'

export class IdbCipherCache implements CipherCache {
  #db: Promise<IDBDatabase> | null = null

  #open(): Promise<IDBDatabase> {
    this.#db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore(FILES)
        req.result.createObjectStore(TREES)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    return this.#db
  }

  async #run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
    try {
      const db = await this.#open()
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode)
        const req = fn(tx.objectStore(store))
        tx.oncomplete = () => resolve(req.result)
        tx.onerror = () => reject(tx.error)
      })
    } catch {
      return undefined // IndexedDB unavailable (private mode etc.) – everything still works, just without the cache
    }
  }

  async get(key: string) {
    return (await this.#run(FILES, 'readonly', (s) => s.get(key))) as CachedFile | undefined
  }
  async put(key: string, file: CachedFile) {
    await this.#run(FILES, 'readwrite', (s) => s.put(file, key))
  }
  async getTree(householdId: string) {
    return (await this.#run(TREES, 'readonly', (s) => s.get(householdId))) as Record<string, string> | undefined
  }
  async putTree(householdId: string, tree: Record<string, string>) {
    await this.#run(TREES, 'readwrite', (s) => s.put(tree, householdId))
  }
  async clear() {
    await this.#run(FILES, 'readwrite', (s) => s.clear())
    await this.#run(TREES, 'readwrite', (s) => s.clear())
  }
}

export class MemoryCipherCache implements CipherCache {
  readonly files = new Map<string, CachedFile>()
  readonly trees = new Map<string, Record<string, string>>()
  async get(key: string) {
    return this.files.get(key)
  }
  async put(key: string, file: CachedFile) {
    this.files.set(key, file)
  }
  async getTree(householdId: string) {
    return this.trees.get(householdId)
  }
  async putTree(householdId: string, tree: Record<string, string>) {
    this.trees.set(householdId, tree)
  }
  async clear() {
    this.files.clear()
    this.trees.clear()
  }
}
