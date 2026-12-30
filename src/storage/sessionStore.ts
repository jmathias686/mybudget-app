/**
 * Keeps an unlocked session across page reloads.
 * Stores the data key as a NON-EXTRACTABLE CryptoKey in IndexedDB (the browser can use it, nobody can read its bytes),
 * plus which login it belongs to. Passwords and the GitHub token are never stored – the token is re-decrypted from the
 * public keyring with the key on resume.
 */
const DB = 'mybudget'
const STORE = 'session'
const KEY = 'current'

export interface PersistedSession {
  dek: CryptoKey
  householdId: string
  slotId: string
  username: string
  /** Epoch ms after which the session must not be resumed. */
  expiresAt: number
  /** "Remember this device": expiry is fixed instead of sliding with activity. */
  remember: boolean
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req.result)
      tx.onerror = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export async function saveSession(s: PersistedSession): Promise<void> {
  try {
    await run('readwrite', (st) => st.put(s, KEY))
  } catch {
    // IndexedDB unavailable (private mode etc.) – the session just won't survive a reload.
  }
}

export async function loadSession(): Promise<PersistedSession | null> {
  try {
    const s = (await run('readonly', (st) => st.get(KEY))) as PersistedSession | undefined
    if (!s) return null
    if (Date.now() > s.expiresAt || !(s.dek instanceof CryptoKey)) {
      await clearSession()
      return null
    }
    return s
  } catch {
    return null
  }
}

export async function extendSession(expiresAt: number): Promise<void> {
  const s = await loadSession()
  if (s && !s.remember) await saveSession({ ...s, expiresAt })
}

export async function clearSession(): Promise<void> {
  try {
    await run('readwrite', (st) => st.delete(KEY))
  } catch {
    // ignore
  }
}
