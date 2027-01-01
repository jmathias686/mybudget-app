import { createKeyring, keyringSchema, openSecretsWithDek, unlockKeyring, type Keyring, type KeyringSecrets } from '../crypto/keyring'
import { fyOf, todayISO } from '../domain/dates'
import { createHousehold, createPlan } from '../domain/defaults'
import { newId } from '../domain/records'
import { docPath, householdDocSchema, planDocSchema } from '../domain/schema'
import { IdbCipherCache } from './cipherCache'
import { EncryptedBackend } from './encryptedBackend'
import { ConflictError, GitHubClient, GitHubError, type RepoConfig } from './github'

/** Device-wide copy of the encrypted data files (ciphertext only) so reloads download just what changed. */
const fileCache = new IdbCipherCache()

export const KEYRING_PATH = 'keyring.json'

const DATA_BRANCH_README = `# MyBudget encrypted data

This branch holds **client-side encrypted** data for the MyBudget app.
Every \`*.enc.json\` file is AES-256-GCM ciphertext; \`keyring.json\` holds per-user key slots
wrapped with Argon2id-derived keys. See docs/security.md on the main branch.

Do not edit these files by hand.
`

export async function fetchKeyring(gh: GitHubClient): Promise<{ keyring: Keyring; sha: string } | null> {
  let file
  try {
    file = await gh.getFile(KEYRING_PATH)
  } catch (err) {
    // No connection: use the last copy saved on this device (it's the same public ciphertext) so a signed-in device still opens.
    const saved = err instanceof GitHubError && err.status === 0 ? await fileCache.get('keyring') : undefined
    if (!saved) throw err
    return { keyring: keyringSchema.parse(JSON.parse(saved.text)), sha: saved.sha }
  }
  if (!file) return null
  await fileCache.put('keyring', file)
  return { keyring: keyringSchema.parse(JSON.parse(file.text)), sha: file.sha }
}

export async function saveKeyring(gh: GitHubClient, keyring: Keyring, sha: string | null): Promise<string> {
  return gh.putFile(KEYRING_PATH, `${JSON.stringify(keyringSchema.parse(keyring), null, 2)}\n`, sha ?? undefined, 'Update keyring')
}

export interface UnlockedVault {
  dek: CryptoKey
  gh: GitHubClient
  backend: EncryptedBackend
  keyring: Keyring
  keyringSha: string
  slotId: string
  mustChangePassword: boolean
  secrets: KeyringSecrets
}

export async function login(config: RepoConfig, username: string, password: string): Promise<UnlockedVault> {
  const anon = new GitHubClient(config)
  const found = await fetchKeyring(anon)
  if (!found) throw new Error('No household has been set up yet')
  const { dek, slot, secrets } = await unlockKeyring(found.keyring, username, password)
  const gh = anon.withToken(secrets.githubToken)
  return {
    dek,
    gh,
    backend: new EncryptedBackend(gh, dek, found.keyring.householdId, found.keyring.dekId, fileCache),
    keyring: found.keyring,
    keyringSha: found.sha,
    slotId: slot.id,
    mustChangePassword: slot.mustChangePassword,
    secrets,
  }
}

/** Resumes a session from a stored (non-extractable) data key. Returns null if the login or key is no longer valid. */
export async function resume(
  config: RepoConfig,
  saved: { dek: CryptoKey; householdId: string; slotId: string },
): Promise<UnlockedVault | null> {
  const anon = new GitHubClient(config)
  const found = await fetchKeyring(anon)
  if (!found || found.keyring.householdId !== saved.householdId) return null
  const slot = found.keyring.slots.find((s) => s.id === saved.slotId)
  if (!slot) return null
  let secrets: KeyringSecrets
  try {
    secrets = await openSecretsWithDek(found.keyring, saved.dek)
  } catch {
    return null // data key was rotated
  }
  const gh = anon.withToken(secrets.githubToken)
  return {
    dek: saved.dek,
    gh,
    backend: new EncryptedBackend(gh, saved.dek, found.keyring.householdId, found.keyring.dekId, fileCache),
    keyring: found.keyring,
    keyringSha: found.sha,
    slotId: slot.id,
    mustChangePassword: slot.mustChangePassword,
    secrets,
  }
}

/**
 * Applies a keyring change and saves it; on a concurrent change the latest keyring is fetched and `change` re-run.
 */
export async function mutateKeyring(
  gh: GitHubClient,
  current: { keyring: Keyring; sha: string },
  change: (k: Keyring) => Promise<Keyring>,
): Promise<{ keyring: Keyring; sha: string }> {
  let state = current
  for (let attempt = 0; ; attempt++) {
    const next = await change(state.keyring)
    try {
      return { keyring: next, sha: await saveKeyring(gh, next, state.sha) }
    } catch (err) {
      if (!(err instanceof ConflictError) || attempt >= 2) throw err
      const latest = await fetchKeyring(gh)
      if (!latest) throw err
      state = latest
    }
  }
}

export interface SetupInput {
  token: string
  tokenExpiresOn?: string
  householdName: string
  owner: { name: string; username: string; password: string }
  partner?: { name: string; username: string; password: string }
}

/** First-run: creates the data branch (if needed), keyring, household and current FY plan. */
export async function setupHousehold(config: RepoConfig, input: SetupInput): Promise<void> {
  const gh = new GitHubClient(config, input.token.trim())
  const access = await gh.checkAccess()
  if (!access.canPush) throw new Error('This token cannot write to the repository. Give it "Contents: Read and write".')
  if (!(await gh.branchExists())) await gh.createOrphanBranch(DATA_BRANCH_README)
  if (await fetchKeyring(gh)) throw new Error('A household already exists. Log in instead.')

  const members = [
    { username: input.owner.username, password: input.owner.password, mustChangePassword: false },
    ...(input.partner
      ? [{ username: input.partner.username, password: input.partner.password, mustChangePassword: true }]
      : []),
  ]
  const { keyring, dek, slotIds } = await createKeyring(members, {
    githubToken: input.token.trim(),
    ...(input.tokenExpiresOn ? { tokenExpiresOn: input.tokenExpiresOn } : {}),
  })

  const people = [
    { id: newId(), name: input.owner.name.trim(), slotId: slotIds[0] },
    ...(input.partner ? [{ id: newId(), name: input.partner.name.trim(), slotId: slotIds[1] }] : []),
  ]
  const household = createHousehold(input.householdName.trim(), people)
  const fy = fyOf(todayISO(), household.settings.fyStartMonth)

  const backend = new EncryptedBackend(gh, dek, keyring.householdId, keyring.dekId, fileCache)
  await backend.overwrite(docPath.household, householdDocSchema, household)
  await backend.overwrite(docPath.plan(fy), planDocSchema, createPlan(fy))
  // Written last: its presence marks setup as complete.
  await saveKeyring(gh, keyring, null)
}
