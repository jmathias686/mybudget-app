import { describe, expect, it } from 'vitest'
import { importAesKey } from '../crypto/aead'
import { randomBytes } from '../crypto/encoding'
import { createPlan } from '../domain/defaults'
import { planDocSchema, type PlanDoc } from '../domain/schema'
import { EncryptedBackend, type FileStore } from './encryptedBackend'
import { ConflictError, type RemoteFile } from './github'

/** In-memory stand-in for the GitHub Contents API with sha-based optimistic concurrency. */
class FakeStore implements FileStore {
  files = new Map<string, RemoteFile>()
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
    return next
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
})
