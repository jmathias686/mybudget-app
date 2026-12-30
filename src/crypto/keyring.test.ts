import { describe, expect, it } from 'vitest'
import { decryptJson, encryptJson, fileAad, importAesKey } from './aead'
import { randomBytes } from './encoding'
import type { KdfCost } from './kdf'
import {
  addMember,
  changePassword,
  createKeyring,
  InvalidCredentialsError,
  keyringSchema,
  unlockKeyring,
  updateSecrets,
} from './keyring'
import { checkPassword } from './passwordPolicy'

// Cheap parameters keep tests fast; production uses DEFAULT_KDF_COST (64 MiB, t=3).
const FAST: KdfCost = { memoryKiB: 1024, iterations: 1, parallelism: 1 }
const ALEX = { username: 'Alex', password: 'copper-violin-tundra-mosaic' }

describe('AES-GCM envelopes', () => {
  it('round-trips JSON and rejects a ciphertext moved to another path', async () => {
    const key = await importAesKey(randomBytes(32))
    const env = await encryptJson(key, 'dek-1', { hello: 'world' }, fileAad('h1', 'ledger/2026-07'))
    expect(JSON.stringify(env)).not.toContain('world')
    await expect(decryptJson(key, env, fileAad('h1', 'ledger/2026-07'))).resolves.toEqual({ hello: 'world' })
    await expect(decryptJson(key, env, fileAad('h1', 'ledger/2026-08'))).rejects.toThrow(/decrypt/)
  })

  it('detects tampering', async () => {
    const key = await importAesKey(randomBytes(32))
    const env = await encryptJson(key, 'dek-1', { amount: 100 }, 'aad')
    const bytes = Uint8Array.from(atob(env.ct), (c) => c.charCodeAt(0))
    bytes[0] ^= 1
    const tampered = { ...env, ct: btoa(String.fromCharCode(...bytes)) }
    await expect(decryptJson(key, tampered, 'aad')).rejects.toThrow(/decrypt/)
  })
})

describe('keyring', () => {
  it('lets each member unlock the same DEK and recover the token; wrong credentials fail generically', async () => {
    const { keyring, dek } = await createKeyring(
      [ALEX, { username: 'sam', password: 'temporary-pass-123', mustChangePassword: true }],
      { githubToken: 'github_pat_test' },
      FAST,
    )
    expect(keyringSchema.parse(keyring)).toBeTruthy()
    expect(JSON.stringify(keyring)).not.toMatch(/github_pat_test|alex|sam/i)

    const env = await encryptJson(dek, 'dek-1', { ok: true }, 'x')
    const asSam = await unlockKeyring(keyring, ' SAM ', 'temporary-pass-123')
    expect(asSam.slot.mustChangePassword).toBe(true)
    expect(asSam.secrets.githubToken).toBe('github_pat_test')
    await expect(decryptJson(asSam.dek, env, 'x')).resolves.toEqual({ ok: true })

    await expect(unlockKeyring(keyring, 'alex', 'wrong-password-123')).rejects.toBeInstanceOf(InvalidCredentialsError)
    await expect(unlockKeyring(keyring, 'nobody', ALEX.password)).rejects.toBeInstanceOf(InvalidCredentialsError)
  })

  it('changes passwords, adds members and rotates secrets without changing the DEK', async () => {
    const { keyring } = await createKeyring([ALEX], { githubToken: 'tok-1' }, FAST)

    const changed = await changePassword(keyring, 'alex', ALEX.password, 'new-passphrase-xyz-42', FAST)
    await expect(unlockKeyring(changed, 'alex', ALEX.password)).rejects.toBeInstanceOf(InvalidCredentialsError)
    await expect(unlockKeyring(changed, 'alex', 'new-passphrase-xyz-42')).resolves.toBeTruthy()

    const { keyring: withSam } = await addMember(
      changed,
      { username: 'alex', password: 'new-passphrase-xyz-42' },
      { username: 'sam', password: 'sams-temp-pass-99' },
      FAST,
    )
    expect((await unlockKeyring(withSam, 'sam', 'sams-temp-pass-99')).slot.mustChangePassword).toBe(true)
    await expect(
      addMember(withSam, { username: 'alex', password: 'new-passphrase-xyz-42' }, { username: 'SAM', password: 'x'.repeat(12) }, FAST),
    ).rejects.toThrow(/taken/)

    const rotated = await updateSecrets(withSam, 'sam', 'sams-temp-pass-99', { githubToken: 'tok-2' })
    expect((await unlockKeyring(rotated, 'alex', 'new-passphrase-xyz-42')).secrets.githubToken).toBe('tok-2')
  })
})

describe('password policy', () => {
  it('requires long passwords that avoid personal context', () => {
    expect(checkPassword('short').ok).toBe(false)
    expect(checkPassword('alexalexalex-2026', ['alex']).problems).toContain(
      'Must not contain your username, name or household name',
    )
    const good = checkPassword('copper-violin-tundra-mosaic', ['alex'])
    expect(good.ok).toBe(true)
    expect(good.score).toBeGreaterThanOrEqual(3)
  })
})
