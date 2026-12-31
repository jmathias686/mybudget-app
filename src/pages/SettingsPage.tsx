import { useState, type FormEvent } from 'react'
import { DataHealthCard } from '../components/DataHealth'
import { AccountsManager } from '../components/AccountForm'
import { CategoriesManager } from '../components/CategoriesManager'
import { Alert, Card, Field, PersonChip, Spinner } from '../components/ui'
import { repoConfig } from '../config'
import { checkPassword } from '../crypto/passwordPolicy'
import { dayNumber } from '../domain/dates'
import { PERSON_COLOURS } from '../domain/defaults'
import { newId } from '../domain/records'
import { useBudget } from '../state/budget'
import { useSession, useUnlocked } from '../state/session'
import { ChangePasswordForm } from './AuthPages'

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err))

function HouseholdSettings() {
  const b = useBudget()
  const s = b.household.settings
  const [name, setName] = useState(s.name)
  const [housing, setHousing] = useState(String(s.housingTargetPct))
  const [autoLock, setAutoLock] = useState(String(s.autoLockMinutes))
  const [trackSplits, setTrackSplits] = useState(s.trackSplits !== false)
  const [people, setPeople] = useState(b.household.people.map((p) => ({ id: p.id, name: p.name, colour: p.colour })))
  const [saved, setSaved] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setSaved(false)
    const ok = await b.updateHousehold((h) => ({
      ...h,
      settings: {
        ...h.settings,
        name: name.trim() || h.settings.name,
        housingTargetPct: Math.min(100, Math.max(0, Number(housing) || 30)),
        autoLockMinutes: Math.min(240, Math.max(1, Math.round(Number(autoLock) || 15))),
        trackSplits,
      },
      people: h.people.map((p) => {
        const edit = people.find((x) => x.id === p.id)
        return edit ? { ...p, name: edit.name.trim() || p.name, colour: edit.colour } : p
      }),
    }))
    setSaved(ok)
  }

  return (
    <Card title="Household">
      <form className="stack" onSubmit={submit}>
        <div className="form-grid">
          <Field label="Household name">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Housing cost target (% of net income)">
            <input className="input" inputMode="decimal" value={housing} onChange={(e) => setHousing(e.target.value)} />
          </Field>
          <Field label="Auto-lock after (minutes idle)">
            <input className="input" inputMode="numeric" value={autoLock} onChange={(e) => setAutoLock(e.target.value)} />
          </Field>
        </div>
        <label className="row small">
          <input type="checkbox" checked={trackSplits} onChange={(e) => setTrackSplits(e.target.checked)} />
          <span>
            <strong>Track split % and who owes whom</strong> – turn off if you pool your money. Shared costs are then simply “Shared”, and
            the Shared tab, settle-up and joint balance are hidden. Nothing is deleted; turn it back on any time.
          </span>
        </label>
        <h3>People</h3>
        {people.map((p, i) => (
          <div key={p.id} className="row">
            <input
              type="color"
              aria-label={`${p.name} colour`}
              value={p.colour}
              onChange={(e) => setPeople(people.map((x, j) => (j === i ? { ...x, colour: e.target.value } : x)))}
            />
            <input
              className="input"
              style={{ maxWidth: 260 }}
              value={p.name}
              onChange={(e) => setPeople(people.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
            />
            {!b.household.people[i]?.slotId && <span className="chip">No login</span>}
          </div>
        ))}
        <div className="row">
          <button className="btn btn-primary" type="submit" disabled={b.saving}>
            Save
          </button>
          {saved && <span className="pos small">Saved</span>}
        </div>
      </form>
    </Card>
  )
}

function AddMember() {
  const { addMember } = useSession()
  const b = useBudget()
  const unlinked = b.household.people.filter((p) => !p.slotId)
  const [personId, setPersonId] = useState(unlinked[0]?.id ?? 'new')
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [temp, setTemp] = useState('')
  const [current, setCurrent] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const tempCheck = temp ? checkPassword(temp, [username]) : null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const slotId = await addMember(current, username, temp)
      const ok = await b.updateHousehold((h) =>
        personId === 'new'
          ? {
              ...h,
              people: [
                ...h.people,
                { id: newId(), name: name.trim() || username, colour: PERSON_COLOURS[h.people.length % PERSON_COLOURS.length], slotId },
              ],
            }
          : { ...h, people: h.people.map((p) => (p.id === personId ? { ...p, slotId } : p)) },
      )
      if (!ok) throw new Error('Login created, but linking it to a person failed – try again from Settings.')
      setDone(`Login “${username}” created. Share the temporary password in person; they’ll set their own on first login.`)
      setUsername('')
      setTemp('')
      setCurrent('')
      setName('')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <div className="form-grid">
        <Field label="Person">
          <select className="input" value={personId} onChange={(e) => setPersonId(e.target.value)}>
            {unlinked.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="new">New person…</option>
          </select>
        </Field>
        {personId === 'new' && (
          <Field label="Name">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        )}
        <Field label="Username">
          <input className="input" autoCapitalize="none" required value={username} onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <Field label="Temporary password" error={tempCheck && !tempCheck.ok ? tempCheck.problems[0] : null}>
          <input className="input" required value={temp} onChange={(e) => setTemp(e.target.value)} />
        </Field>
        <Field label="Your current password" hint="Needed to share the data key">
          <input className="input" type="password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
      </div>
      {error && <Alert>{error}</Alert>}
      {done && <Alert kind="info">{done}</Alert>}
      <div>
        <button className="btn" type="submit" disabled={busy || !tempCheck?.ok}>
          {busy ? <Spinner label="Adding…" /> : 'Add member'}
        </button>
      </div>
    </form>
  )
}

function RotateToken() {
  const { rotateToken } = useSession()
  const session = useUnlocked()
  const { today } = useBudget()
  const [token, setToken] = useState('')
  const [expires, setExpires] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const daysLeft = session.tokenExpiresOn ? dayNumber(session.tokenExpiresOn) - dayNumber(today) : null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setDone(false)
    try {
      await rotateToken(password, token, expires || undefined)
      setDone(true)
      setToken('')
      setPassword('')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      {daysLeft !== null && (
        <Alert kind={daysLeft < 30 ? 'warn' : 'info'}>
          Current token expires {session.tokenExpiresOn} ({daysLeft} days).
        </Alert>
      )}
      <div className="form-grid">
        <Field label="New fine-grained token">
          <input className="input" type="password" autoComplete="off" required value={token} onChange={(e) => setToken(e.target.value)} />
        </Field>
        <Field label="Expires on">
          <input className="input" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
        </Field>
        <Field label="Your password">
          <input className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
      </div>
      {error && <Alert>{error}</Alert>}
      {done && <Alert kind="info">Token updated. Revoke the old token on GitHub. The new one is used from the next login.</Alert>}
      <div>
        <button className="btn" type="submit" disabled={busy}>
          {busy ? <Spinner label="Encrypting…" /> : 'Replace token'}
        </button>
      </div>
    </form>
  )
}

export function SettingsPage() {
  const session = useUnlocked()
  const b = useBudget()
  const demo = session.mode === 'demo'

  const exportJson = () => {
    if (!confirm('The export is NOT encrypted. Store it somewhere safe and delete it when done. Continue?')) return
    const blob = new Blob([JSON.stringify(b.exportAll(), null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `mybudget-FY${b.fy}-${b.today}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <>
      <div className="page-header">
        <h1>Settings</h1>
      </div>
      <DataHealthCard />
      <HouseholdSettings />
      <AccountsManager />
      <CategoriesManager />

      <Card title="Members & security">
        {demo ? (
          <Alert kind="info">Password and member management are disabled in demo mode.</Alert>
        ) : (
          <div className="stack">
            <div className="row small muted">
              {session.memberCount} login{session.memberCount === 1 ? '' : 's'} ·{' '}
              {b.household.people.map((p) => (
                <PersonChip key={p.id} person={p} />
              ))}
            </div>
            <h3>Change your password</h3>
            <ChangePasswordForm />
            <h3>Add a member</h3>
            <AddMember />
          </div>
        )}
      </Card>

      <Card title="GitHub storage">
        <p className="small muted" style={{ marginTop: 0 }}>
          Encrypted files live on the <code>{repoConfig.branch}</code> branch of{' '}
          <a href={`https://github.com/${repoConfig.owner}/${repoConfig.repo}/tree/${repoConfig.branch}`} target="_blank" rel="noreferrer">
            {repoConfig.owner}/{repoConfig.repo}
          </a>
          .
        </p>
        {demo ? <Alert kind="info">Not connected in demo mode.</Alert> : <RotateToken />}
      </Card>

      <Card title="Backup">
        <p className="small muted" style={{ marginTop: 0 }}>
          Download the decrypted household, plan and ledger for {`FY${b.fy}`} as JSON.
        </p>
        <button className="btn" onClick={exportJson}>
          Export JSON
        </button>
      </Card>
    </>
  )
}
