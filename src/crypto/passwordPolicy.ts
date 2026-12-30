export interface PasswordCheck {
  ok: boolean
  /** 0 (very weak) – 4 (strong) */
  score: 0 | 1 | 2 | 3 | 4
  problems: string[]
}

export const MIN_PASSWORD_LENGTH = 12

const COMMON = ['password', 'qwerty', '123456', 'letmein', 'welcome', 'budget', 'iloveyou', 'admin', 'monkey']

/**
 * Lightweight passphrase policy. The keyring is public, so passwords must withstand offline guessing.
 * `context` = words that must not appear (username, household name, people's names).
 */
export function checkPassword(password: string, context: string[] = []): PasswordCheck {
  const problems: string[] = []
  const lower = password.toLowerCase()

  if (password.length < MIN_PASSWORD_LENGTH) problems.push(`Use at least ${MIN_PASSWORD_LENGTH} characters`)
  if (context.some((w) => w.trim().length >= 3 && lower.includes(w.trim().toLowerCase())))
    problems.push('Must not contain your username, name or household name')
  if (COMMON.some((w) => lower.includes(w))) problems.push('Contains a very common password')
  if (/^(.)\1+$/.test(password)) problems.push('Must not be a single repeated character')

  let pool = 0
  if (/[a-z]/.test(password)) pool += 26
  if (/[A-Z]/.test(password)) pool += 26
  if (/\d/.test(password)) pool += 10
  if (/[^a-zA-Z0-9]/.test(password)) pool += 33
  const unique = new Set(password).size
  const bits = Math.min(password.length, unique * 2) * Math.log2(Math.max(pool, 1))
  let score: PasswordCheck['score'] = bits < 45 ? 0 : bits < 60 ? 1 : bits < 75 ? 2 : bits < 95 ? 3 : 4
  if (problems.length > 0) score = Math.min(score, 1) as PasswordCheck['score']

  return { ok: problems.length === 0, score, problems }
}
