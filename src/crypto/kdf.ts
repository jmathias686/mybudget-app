import { argon2id } from 'hash-wasm'
import { z } from 'zod'
import { importAesKey } from './aead'
import { fromBase64, randomBytes, toBase64 } from './encoding'

export const kdfParamsSchema = z.object({
  alg: z.literal('argon2id'),
  memoryKiB: z.number().int().min(1024),
  iterations: z.number().int().min(1),
  parallelism: z.number().int().min(1),
  salt: z.string(),
})
export type KdfParams = z.infer<typeof kdfParamsSchema>
export type KdfCost = Pick<KdfParams, 'memoryKiB' | 'iterations' | 'parallelism'>

/** 64 MiB, 3 passes – above the OWASP minimum (19 MiB, t=2) while staying ~1 s on phones. */
export const DEFAULT_KDF_COST: KdfCost = { memoryKiB: 65_536, iterations: 3, parallelism: 1 }

export function newKdfParams(cost: KdfCost = DEFAULT_KDF_COST): KdfParams {
  return { alg: 'argon2id', ...cost, salt: toBase64(randomBytes(16)) }
}

/** Derives a non-extractable AES-256-GCM key-encryption key from a password. */
export async function deriveKek(password: string, params: KdfParams): Promise<CryptoKey> {
  const raw = await argon2id({
    password: password.normalize('NFKC'),
    salt: fromBase64(params.salt),
    iterations: params.iterations,
    parallelism: params.parallelism,
    memorySize: params.memoryKiB,
    hashLength: 32,
    outputType: 'binary',
  })
  const bytes = new Uint8Array(raw)
  try {
    return await importAesKey(bytes, false)
  } finally {
    bytes.fill(0)
    raw.fill(0)
  }
}
