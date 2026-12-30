import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { Alert, Field, PasswordStrength, Spinner } from '../components/ui'
import { repoConfig } from '../config'
import { checkPassword } from '../crypto/passwordPolicy'
import { GitHubClient } from '../storage/github'
import { fetchKeyring, setupHousehold } from '../storage/vault'
import { loadPrefs } from '../state/prefs'
import { useSession } from '../state/session'

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err))

export function LoginPage() {
  const { login, startDemo, session } = useSession()
  const [username, setUsername] = useState(() => loadPrefs().lastUsername ?? '')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasHousehold, setHasHousehold] = useState<boolean | null>(null)

  useEffect(() => {
    fetchKeyring(new GitHubClient(repoConfig))
      .then((k) => setHasHousehold(!!k))
      .catch(() => setHasHousehold(null))
  }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await login(username, password, remember)
    } catch (err) {
      setError(errorMessage(err))
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-wrap">
      <div className="card auth-card stack">
        <div className="row">
          <img src="./favicon.svg" alt="" width={36} height={36} />
          <div>
            <h1>MyBudget</h1>
            <div className="muted small">Private household budgeting</div>
          </div>
        </div>
        {session.status === 'locked' && session.reason === 'idle' && (
          <Alert kind="info">Locked after a period of inactivity.</Alert>
        )}
        {hasHousehold === false && (
          <Alert kind="info">
            No household has been set up yet. <Link to="/setup">Set up your household →</Link>
          </Alert>
        )}
        <form className="stack" onSubmit={submit}>
          <Field label="Username">
            <input
              className="input"
              autoComplete="username"
              autoCapitalize="none"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </Field>
          <Field label="Password">
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <label className="row small">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Remember this device for 30 days (only on your own phone / computer)
          </label>
          {error && <Alert>{error}</Alert>}
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? <Spinner label="Unlocking…" /> : 'Unlock'}
          </button>
        </form>
        <hr style={{ border: 0, borderTop: '1px solid var(--border)', width: '100%' }} />
        <button className="btn" type="button" onClick={startDemo}>
          Explore the demo
        </button>
        <p className="muted small" style={{ margin: 0 }}>
          Your data is encrypted in this browser before it is saved. Keys never leave your device.
        </p>
      </div>
    </div>
  )
}

function tempPassword(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  const chars = Array.from(crypto.getRandomValues(new Uint8Array(15)), (b) => alphabet[b % alphabet.length])
  return [0, 5, 10].map((i) => chars.slice(i, i + 5).join('')).join('-')
}

export function SetupPage() {
  const { login } = useSession()
  const navigate = useNavigate()
  const [step, setStep] = useState(0)
  const [token, setToken] = useState('')
  const [tokenExpiresOn, setTokenExpiresOn] = useState('')
  const [tokenOk, setTokenOk] = useState(false)
  const [householdName, setHouseholdName] = useState('')
  const [owner, setOwner] = useState({ name: '', username: '', password: '', confirm: '' })
  const [withPartner, setWithPartner] = useState(true)
  const [partner, setPartner] = useState({ name: '', username: '', password: tempPassword() })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const ownerCheck = owner.password ? checkPassword(owner.password, [owner.username, owner.name, householdName]) : null

  const verifyToken = async () => {
    setBusy(true)
    setError(null)
    try {
      const { canPush } = await new GitHubClient(repoConfig, token.trim()).checkAccess()
      if (!canPush) throw new Error('Token can read but not write. Grant "Contents: Read and write".')
      if (await fetchKeyring(new GitHubClient(repoConfig, token.trim())))
        throw new Error('A household already exists in this repository – log in instead.')
      setTokenOk(true)
      setStep(1)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const step1Valid =
    householdName.trim() &&
    owner.name.trim() &&
    owner.username.trim() &&
    ownerCheck?.ok &&
    owner.password === owner.confirm
  const partnerValid =
    !withPartner ||
    (partner.name.trim() &&
      partner.username.trim() &&
      partner.username.trim().toLowerCase() !== owner.username.trim().toLowerCase() &&
      partner.password.length >= 12)

  const create = async () => {
    setBusy(true)
    setError(null)
    try {
      await setupHousehold(repoConfig, {
        token,
        tokenExpiresOn: tokenExpiresOn || undefined,
        householdName,
        owner,
        partner: withPartner ? partner : undefined,
      })
      await login(owner.username, owner.password)
      navigate('/')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-wrap">
      <div className="card auth-card wide stack">
        <div className="steps" aria-hidden>
          {[0, 1, 2].map((i) => (
            <span key={i} className={i <= step ? 'done' : ''} />
          ))}
        </div>
        <h1>Set up your household</h1>
        <p className="muted small" style={{ margin: 0 }}>
          Data is stored encrypted on the <code>{repoConfig.branch}</code> branch of{' '}
          <code>
            {repoConfig.owner}/{repoConfig.repo}
          </code>
          .
        </p>

        {step === 0 && (
          <div className="stack">
            <h2>1. Connect GitHub</h2>
            <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>
              <li>
                Open{' '}
                <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">
                  GitHub → Fine-grained tokens → Generate new token
                </a>
              </li>
              <li>
                Repository access: <strong>Only select repositories</strong> → <code>{repoConfig.repo}</code>
              </li>
              <li>
                Permissions → Repository → <strong>Contents: Read and write</strong> (nothing else)
              </li>
              <li>Pick an expiry (up to a year) and paste the token below</li>
            </ol>
            <Field label="Fine-grained token" hint="Stored only inside the encrypted keyring – never in plain text.">
              <input
                className="input"
                type="password"
                autoComplete="off"
                value={token}
                onChange={(e) => {
                  setToken(e.target.value)
                  setTokenOk(false)
                }}
                placeholder="github_pat_…"
              />
            </Field>
            <Field label="Token expiry date (optional)" hint="Used to remind you to rotate it">
              <input className="input" type="date" value={tokenExpiresOn} onChange={(e) => setTokenExpiresOn(e.target.value)} />
            </Field>
            {error && <Alert>{error}</Alert>}
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <Link to="/">← Back to login</Link>
              <button className="btn btn-primary" disabled={!token.trim() || busy} onClick={verifyToken}>
                {busy ? <Spinner label="Checking…" /> : 'Verify & continue'}
              </button>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="stack">
            <h2>2. Household & you</h2>
            <div className="form-grid">
              <Field label="Household name">
                <input className="input" value={householdName} onChange={(e) => setHouseholdName(e.target.value)} placeholder="e.g. Our place" />
              </Field>
              <Field label="Your name">
                <input className="input" value={owner.name} onChange={(e) => setOwner({ ...owner, name: e.target.value })} />
              </Field>
              <Field label="Username">
                <input
                  className="input"
                  autoCapitalize="none"
                  autoComplete="username"
                  value={owner.username}
                  onChange={(e) => setOwner({ ...owner, username: e.target.value })}
                />
              </Field>
            </div>
            <Field label="Passphrase" hint="At least 12 characters. 4+ random words works well, e.g. copper-violin-tundra-mosaic">
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                value={owner.password}
                onChange={(e) => setOwner({ ...owner, password: e.target.value })}
              />
            </Field>
            <PasswordStrength check={ownerCheck} />
            <Field label="Confirm passphrase" error={owner.confirm && owner.confirm !== owner.password ? 'Does not match' : null}>
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                value={owner.confirm}
                onChange={(e) => setOwner({ ...owner, confirm: e.target.value })}
              />
            </Field>
            <Alert kind="warn">
              There is no password reset. If every member forgets their passphrase the data cannot be recovered.
            </Alert>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <button className="btn" onClick={() => setStep(0)}>
                Back
              </button>
              <button className="btn btn-primary" disabled={!step1Valid || !tokenOk} onClick={() => setStep(2)}>
                Continue
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="stack">
            <h2>3. Your partner (optional)</h2>
            <label className="row">
              <input type="checkbox" checked={withPartner} onChange={(e) => setWithPartner(e.target.checked)} />
              Add a second member now
            </label>
            {withPartner && (
              <>
                <div className="form-grid">
                  <Field label="Their name">
                    <input className="input" value={partner.name} onChange={(e) => setPartner({ ...partner, name: e.target.value })} />
                  </Field>
                  <Field label="Their username">
                    <input
                      className="input"
                      autoCapitalize="none"
                      value={partner.username}
                      onChange={(e) => setPartner({ ...partner, username: e.target.value })}
                    />
                  </Field>
                </div>
                <Field label="Temporary password" hint="Share it in person. They must change it on first login.">
                  <div className="row">
                    <input
                      className="input"
                      style={{ flex: 1, fontFamily: 'ui-monospace, monospace' }}
                      value={partner.password}
                      onChange={(e) => setPartner({ ...partner, password: e.target.value })}
                    />
                    <button type="button" className="btn" onClick={() => setPartner({ ...partner, password: tempPassword() })}>
                      Regenerate
                    </button>
                  </div>
                </Field>
              </>
            )}
            {error && <Alert>{error}</Alert>}
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <button className="btn" onClick={() => setStep(1)} disabled={busy}>
                Back
              </button>
              <button className="btn btn-primary" disabled={!partnerValid || busy} onClick={create}>
                {busy ? <Spinner label="Encrypting & saving…" /> : 'Create household'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export function ChangePasswordForm({ onDone, forced = false }: { onDone?: () => void; forced?: boolean }) {
  const { session, changePassword } = useSession()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const username = session.status === 'unlocked' ? session.username : ''
  const check = next ? checkPassword(next, [username]) : null
  const valid = current && check?.ok && next === confirm && next !== current

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await changePassword(current, next)
      setDone(true)
      setCurrent('')
      setNext('')
      setConfirm('')
      onDone?.()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <Field label={forced ? 'Temporary password' : 'Current password'}>
        <input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      </Field>
      <Field label="New passphrase" hint="At least 12 characters; 4+ random words recommended">
        <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
      </Field>
      <PasswordStrength check={check} />
      <Field label="Confirm new passphrase" error={confirm && confirm !== next ? 'Does not match' : null}>
        <input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </Field>
      {error && <Alert>{error}</Alert>}
      {done && !forced && <Alert kind="info">Password changed.</Alert>}
      <div>
        <button className="btn btn-primary" type="submit" disabled={!valid || busy}>
          {busy ? <Spinner label="Re-encrypting key…" /> : 'Change password'}
        </button>
      </div>
    </form>
  )
}

export function ForcedPasswordChangePage() {
  const { lock } = useSession()
  return (
    <div className="auth-wrap">
      <div className="card auth-card stack">
        <h1>Choose your passphrase</h1>
        <p className="muted small" style={{ margin: 0 }}>
          You signed in with a temporary password. Pick a passphrase only you know – it encrypts your access to the household data.
        </p>
        <ChangePasswordForm forced />
        <button className="btn btn-ghost" onClick={() => lock('manual')}>
          Cancel and lock
        </button>
      </div>
    </div>
  )
}
