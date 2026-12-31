import { z } from 'zod'
import { decryptJson, encryptJson, envelopeSchema, fileAad, importAesKey, openBytes, sealBytes, sealedSchema } from './aead'
import { randomBytes, sha256Base64, type Bytes } from './encoding'
import { object } from '../domain/schema'
import { DEFAULT_KDF_COST, deriveKek, kdfParamsSchema, newKdfParams, type KdfCost } from './kdf'

export const keySlotSchema = object({
  id: z.string(),
  lookup: z.string(),
  kdf: kdfParamsSchema,
  wrappedDek: sealedSchema,
  mustChangePassword: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type KeySlot = z.infer<typeof keySlotSchema>

export const keyringSchema = object({
  v: z.literal(1),
  householdId: z.string(),
  dekId: z.string(),
  slots: z.array(keySlotSchema).min(1),
  secrets: envelopeSchema,
})
export type Keyring = z.infer<typeof keyringSchema>

export const secretsSchema = object({
  githubToken: z.string().min(1),
  tokenExpiresOn: z.string().optional(),
})
export type KeyringSecrets = z.infer<typeof secretsSchema>

export interface NewMember {
  username: string
  password: string
  mustChangePassword?: boolean
}

export class InvalidCredentialsError extends Error {
  constructor() {
    super('Incorrect username or password')
    this.name = 'InvalidCredentialsError'
  }
}

export function normaliseUsername(username: string): string {
  return username.trim().toLowerCase()
}

/** Obscures usernames in the public keyring. Not a secret – usernames are low entropy. */
export function usernameLookup(householdId: string, username: string): Promise<string> {
  return sha256Base64(`${householdId}:${normaliseUsername(username)}`)
}

const slotAad = (slotId: string) => `slot:${slotId}`
const secretsAad = (householdId: string) => fileAad(householdId, 'keyring/secrets')

async function makeSlot(
  householdId: string,
  rawDek: Bytes,
  member: NewMember,
  cost: KdfCost,
  now: string,
): Promise<KeySlot> {
  const id = crypto.randomUUID()
  const kdf = newKdfParams(cost)
  const kek = await deriveKek(member.password, kdf)
  return {
    id,
    lookup: await usernameLookup(householdId, member.username),
    kdf,
    wrappedDek: await sealBytes(kek, rawDek, slotAad(id)),
    mustChangePassword: member.mustChangePassword ?? false,
    createdAt: now,
    updatedAt: now,
  }
}

async function findSlot(keyring: Keyring, username: string): Promise<KeySlot | undefined> {
  const lookup = await usernameLookup(keyring.householdId, username)
  return keyring.slots.find((s) => s.lookup === lookup)
}

/** Unwraps the raw DEK bytes. Callers must zero the bytes when done. */
async function unwrapRawDek(keyring: Keyring, username: string, password: string): Promise<{ raw: Bytes; slot: KeySlot }> {
  const slot = await findSlot(keyring, username)
  if (!slot) throw new InvalidCredentialsError()
  const kek = await deriveKek(password, slot.kdf)
  try {
    return { raw: await openBytes(kek, slot.wrappedDek, slotAad(slot.id)), slot }
  } catch {
    throw new InvalidCredentialsError()
  }
}

export async function createKeyring(
  members: NewMember[],
  secrets: KeyringSecrets,
  cost: KdfCost = DEFAULT_KDF_COST,
): Promise<{ keyring: Keyring; dek: CryptoKey; slotIds: string[] }> {
  const names = members.map((m) => normaliseUsername(m.username))
  if (names.some((n) => !n)) throw new Error('Username is required')
  if (new Set(names).size !== names.length) throw new Error('Usernames must be unique')

  const householdId = crypto.randomUUID()
  const dekId = 'dek-1'
  const now = new Date().toISOString()
  const raw = randomBytes(32)
  try {
    const slots: KeySlot[] = []
    for (const m of members) slots.push(await makeSlot(householdId, raw, m, cost, now))
    const dek = await importAesKey(raw, false)
    const keyring: Keyring = {
      v: 1,
      householdId,
      dekId,
      slots,
      secrets: await encryptJson(dek, dekId, secretsSchema.parse(secrets), secretsAad(householdId)),
    }
    return { keyring, dek, slotIds: slots.map((s) => s.id) }
  } finally {
    raw.fill(0)
  }
}

export async function unlockKeyring(
  keyring: Keyring,
  username: string,
  password: string,
): Promise<{ dek: CryptoKey; slot: KeySlot; secrets: KeyringSecrets }> {
  const { raw, slot } = await unwrapRawDek(keyring, username, password)
  try {
    const dek = await importAesKey(raw, false)
    const secrets = secretsSchema.parse(await decryptJson(dek, keyring.secrets, secretsAad(keyring.householdId)))
    return { dek, slot, secrets }
  } finally {
    raw.fill(0)
  }
}

/** Re-opens the keyring secrets with an already-unlocked data key (session resume). Fails if the key no longer matches. */
export async function openSecretsWithDek(keyring: Keyring, dek: CryptoKey): Promise<KeyringSecrets> {
  return secretsSchema.parse(await decryptJson(dek, keyring.secrets, secretsAad(keyring.householdId)))
}

export async function addMember(
  keyring: Keyring,
  current: { username: string; password: string },
  member: NewMember,
  cost: KdfCost = DEFAULT_KDF_COST,
): Promise<{ keyring: Keyring; slotId: string }> {
  if (await findSlot(keyring, member.username)) throw new Error('That username is already taken')
  const { raw } = await unwrapRawDek(keyring, current.username, current.password)
  try {
    const slot = await makeSlot(
      keyring.householdId,
      raw,
      { ...member, mustChangePassword: member.mustChangePassword ?? true },
      cost,
      new Date().toISOString(),
    )
    return { keyring: { ...keyring, slots: [...keyring.slots, slot] }, slotId: slot.id }
  } finally {
    raw.fill(0)
  }
}

export async function changePassword(
  keyring: Keyring,
  username: string,
  currentPassword: string,
  newPassword: string,
  cost: KdfCost = DEFAULT_KDF_COST,
): Promise<Keyring> {
  const { raw, slot } = await unwrapRawDek(keyring, username, currentPassword)
  try {
    const kdf = newKdfParams(cost)
    const kek = await deriveKek(newPassword, kdf)
    const updated: KeySlot = {
      ...slot,
      kdf,
      wrappedDek: await sealBytes(kek, raw, slotAad(slot.id)),
      mustChangePassword: false,
      updatedAt: new Date().toISOString(),
    }
    return { ...keyring, slots: keyring.slots.map((s) => (s.id === slot.id ? updated : s)) }
  } finally {
    raw.fill(0)
  }
}

export async function updateSecrets(
  keyring: Keyring,
  username: string,
  password: string,
  secrets: KeyringSecrets,
): Promise<Keyring> {
  const { dek } = await unlockKeyring(keyring, username, password)
  return {
    ...keyring,
    secrets: await encryptJson(dek, keyring.dekId, secretsSchema.parse(secrets), secretsAad(keyring.householdId)),
  }
}

export function removeSlot(keyring: Keyring, slotId: string): Keyring {
  const slots = keyring.slots.filter((s) => s.id !== slotId)
  if (slots.length === 0) throw new Error('Cannot remove the last member')
  return { ...keyring, slots }
}
