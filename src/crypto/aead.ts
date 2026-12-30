import { z } from 'zod'
import { fromBase64, randomBytes, toBase64, utf8Decode, utf8Encode, type Bytes } from './encoding'

export const sealedSchema = z.object({ iv: z.string(), ct: z.string() })
export type Sealed = z.infer<typeof sealedSchema>

export const envelopeSchema = z.object({
  v: z.literal(1),
  alg: z.literal('A256GCM'),
  kid: z.string(),
  iv: z.string(),
  ct: z.string(),
})
export type Envelope = z.infer<typeof envelopeSchema>

export class DecryptionError extends Error {
  constructor(message = 'Unable to decrypt – wrong key or tampered data') {
    super(message)
    this.name = 'DecryptionError'
  }
}

/** Binds a ciphertext to its household and logical path so files can't be swapped. */
export function fileAad(householdId: string, path: string): string {
  return `mybudget:v1:${householdId}:${path}`
}

export function importAesKey(raw: Bytes, extractable = false): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, extractable, ['encrypt', 'decrypt'])
}

export async function sealBytes(key: CryptoKey, plaintext: Bytes, aad: string): Promise<Sealed> {
  const iv = randomBytes(12)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8Encode(aad) }, key, plaintext)
  return { iv: toBase64(iv), ct: toBase64(new Uint8Array(ct)) }
}

export async function openBytes(key: CryptoKey, sealed: Sealed, aad: string): Promise<Bytes> {
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(sealed.iv), additionalData: utf8Encode(aad) },
      key,
      fromBase64(sealed.ct),
    )
    return new Uint8Array(pt)
  } catch {
    throw new DecryptionError()
  }
}

export async function encryptJson(key: CryptoKey, kid: string, value: unknown, aad: string): Promise<Envelope> {
  const sealed = await sealBytes(key, utf8Encode(JSON.stringify(value)), aad)
  return { v: 1, alg: 'A256GCM', kid, ...sealed }
}

export async function decryptJson(key: CryptoKey, envelope: Envelope, aad: string): Promise<unknown> {
  return JSON.parse(utf8Decode(await openBytes(key, envelope, aad)))
}
