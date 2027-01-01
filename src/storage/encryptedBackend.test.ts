import { describe, expect, it } from 'vitest'
import { importAesKey } from '../crypto/aead'
import { randomBytes } from '../crypto/encoding'
import { createPlan } from '../domain/defaults'
import { createHousehold } from '../domain/defaults'
import { householdDocSchema, planDocSchema, type HouseholdDoc, type PlanDoc } from '../domain/schema'
import { op } from './backend'
import { MemoryCipherCache } from './cipherCache'
import { EncryptedBackend, type FileStore } from './encryptedBackend'
import { ConflictError, GitHubError, gitBlobSha, type RemoteFile } from './github'

/** In-memory stand-in for the GitHub Contents + Git Data APIs with sha-based optimistic concurrency. */
class FakeStore implements FileStore {
  files = new Map<string, RemoteFile>()
  commits = 0
  blobReads = 0
  #n = 0
  async getFile(path: string) {
    return this.files.get(path) ?? null
  }
  async getSha(path: string) {
    return this.files.get(path)?.sha ?? null
  }
  async listDir(dir: string) {
    return [...this.files.keys()].filter((k) => k.startsWith(`${dir}/`)).map((k) => k.slice(dir.length + 1))
  }
  async putFile(path: string, text: string, sha: string | undefined) {
    const current = this.files.get(path)
    if ((current?.sha ?? undefined) !== sha) throw new ConflictError(current ? 409 : 422)
    const next = `sha-${++this.#n}`
    this.files.set(path, { text, sha: next })
    this.commits++
    return next
  }
  async getHead() {
    return { commit: `c${this.commits}`, tree: `t${this.commits}` }
  }
  async listTree() {
    return new Map([...this.files].map(([path, f]) => [path, f.sha]))
  }
  async getBlob(sha: string) {
    this.blobReads++
    return [...this.files.values()].find((f) => f.sha === sha)!.text
  }
  async commitFiles(head: { commit: string }, files: Array<{ path: string; text: string }>) {
    if (head.commit !== `c${this.commits}`) throw new ConflictError(422)
    const shas: Record<string, string> = {}
    for (const f of files) {
      shas[f.path] = `sha-${++this.#n}`
      this.files.set(f.path, { text: f.text, sha: shas[f.path] })
    }
    this.commits++
    return shas
  }
}

const addIncome = (name: string) => (plan: PlanDoc | null): PlanDoc => {
  const base = plan ?? createPlan(2027)
  return {
    ...base,
    incomes: [
      ...base.incomes,
      {
        id: name,
        personId: 'p1',
        name,
        netAmount: 100,
        schedule: { frequency: 'monthly', startDate: '2026-07-01' },
        createdAt: '',
        createdBy: 'p1',
        updatedAt: '',
        updatedBy: 'p1',
      },
    ],
  }
}

describe('EncryptedBackend', () => {
  it('stores only ciphertext and reads it back', async () => {
    const store = new FakeStore()
    const backend = new EncryptedBackend(store, await importAesKey(randomBytes(32)), 'h1', 'dek-1')
    await backend.update('plans/FY2027', planDocSchema, addIncome('Salary'))
    const raw = store.files.get('plans/FY2027.enc.json')!.text
    expect(raw).not.toContain('Salary')
    expect((await backend.read('plans/FY2027', planDocSchema))?.incomes[0].name).toBe('Salary')
    expect(await backend.list('plans')).toEqual(['plans/FY2027'])
  })

  it('re-applies the mutation on a concurrent edit so neither change is lost', async () => {
    const store = new FakeStore()
    const dek = await importAesKey(randomBytes(32))
    const alexDevice = new EncryptedBackend(store, dek, 'h1', 'dek-1')
    const samDevice = new EncryptedBackend(store, dek, 'h1', 'dek-1')

    await alexDevice.update('plans/FY2027', planDocSchema, addIncome('first'))
    await samDevice.read('plans/FY2027', planDocSchema)
    await alexDevice.update('plans/FY2027', planDocSchema, addIncome('alex'))
    // Sam's cached sha is stale -> conflict -> refetch -> re-apply
    const result = await samDevice.update('plans/FY2027', planDocSchema, addIncome('sam'))
    expect(result.incomes.map((i) => i.name)).toEqual(['first', 'alex', 'sam'])
  })

  it('syncs with one listing and only downloads files that changed since the cached copy', async () => {
    const store = new FakeStore()
    const dek = await importAesKey(randomBytes(32))
    const cache = new MemoryCipherCache()
    const writer = new EncryptedBackend(store, dek, 'h1', 'dek-1')
    await writer.update('plans/FY2027', planDocSchema, addIncome('a'))
    await writer.update('plans/FY2028', planDocSchema, addIncome('b'))

    const first = new EncryptedBackend(store, dek, 'h1', 'dek-1', cache)
    await first.sync()
    expect(store.blobReads).toBe(2)
    await writer.update('plans/FY2028', planDocSchema, addIncome('c'))

    const reload = new EncryptedBackend(store, dek, 'h1', 'dek-1', cache)
    await reload.sync()
    expect(store.blobReads).toBe(3)
    expect(await reload.list('plans')).toEqual(['plans/FY2027', 'plans/FY2028'])
    expect((await reload.read('plans/FY2028', planDocSchema))?.incomes.map((i) => i.name)).toEqual(['b', 'c'])
  })

  it('saves several documents in one commit without losing another device’s change', async () => {
    const store = new FakeStore()
    const dek = await importAesKey(randomBytes(32))
    const alex = new EncryptedBackend(store, dek, 'h1', 'dek-1')
    const sam = new EncryptedBackend(store, dek, 'h1', 'dek-1')
    const rename = (name: string) => (h: HouseholdDoc | null): HouseholdDoc => ({ ...(h ?? createHousehold('H', [{ id: 'p1', name: 'A' }])), settings: { ...(h ?? createHousehold('H', [{ id: 'p1', name: 'A' }])).settings, name } })
    await alex.update('household', householdDocSchema, rename('first'))
    await alex.sync()
    await sam.update('plans/FY2027', planDocSchema, addIncome('sam'))
    const before = store.commits

    const [hh, plan] = await alex.updateMany([op('household', householdDocSchema, rename('both')), op('plans/FY2027', planDocSchema, addIncome('alex'))])
    expect(store.commits).toBe(before + 1)
    expect(hh.settings.name).toBe('both')
    expect(plan.incomes.map((i) => i.name)).toEqual(['sam', 'alex'])
  })

  it('knows git blob shas without asking GitHub', async () => {
    expect(await gitBlobSha('hello\n')).toBe('ce013625030ba8dba906f756967f9e9ca394464a')
  })

  it('opens from the saved copy when offline: reads work, saving is refused', async () => {
    const store = new FakeStore()
    const dek = await importAesKey(randomBytes(32))
    const cache = new MemoryCipherCache()
    const writer = new EncryptedBackend(store, dek, 'h1', 'dek-1')
    await writer.update('plans/FY2027', planDocSchema, addIncome('Salary'))
    await new EncryptedBackend(store, dek, 'h1', 'dek-1', cache).sync()

    const down = (): never => {
      throw new GitHubError(0, 'Network error')
    }
    const offlineStore = Object.assign(Object.create(store), { getHead: down, listTree: down, getFile: down, getBlob: down, putFile: down, commitFiles: down }) as FileStore
    const offline = new EncryptedBackend(offlineStore, dek, 'h1', 'dek-1', cache)
    await offline.sync()
    expect(offline.offline).toBe(true)
    expect((await offline.read('plans/FY2027', planDocSchema))?.incomes[0].name).toBe('Salary')
    await expect(offline.update('plans/FY2027', planDocSchema, addIncome('x'))).rejects.toThrow(/offline/i)
    await expect(new EncryptedBackend(offlineStore, dek, 'h1', 'dek-1').sync()).rejects.toThrow(/Network error/)
  })
})
