import { useState } from 'react'
import { todayISO } from '../domain/dates'
import { formatMoney, parseMoney } from '../domain/money'
import { newId, upsertById } from '../domain/records'
import { ACCOUNT_KINDS, type Account } from '../domain/schema'
import { useBudget } from '../state/budget'
import { ACCOUNT_KIND_LABELS, KIND_ICON } from './accountMeta'
import { ChoiceGroup, MoneyInput } from './inputs'
import { Alert, Card, EmptyState, Field, Modal, PayerChip } from './ui'

export function AccountForm({ existing, onClose, defaultKind }: { existing?: Account; onClose: () => void; defaultKind?: Account['kind'] }) {
  const b = useBudget()
  const people = b.household.people
  const [name, setName] = useState(existing?.name ?? '')
  const [institution, setInstitution] = useState(existing?.institution ?? '')
  const [kind, setKind] = useState<Account['kind']>(existing?.kind ?? defaultKind ?? 'everyday')
  const [owner, setOwner] = useState(existing ? (existing.ownership.type === 'joint' ? 'joint' : existing.ownership.personId) : 'joint')
  const [balance, setBalance] = useState(existing?.balance !== undefined ? (existing.balance / 100).toFixed(2) : '')
  const [asOf, setAsOf] = useState(existing?.balanceAsOf ?? todayISO())
  const [archived, setArchived] = useState(existing?.archived ?? false)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    if (!name.trim()) return setError('Give the account a name')
    const cents = balance.trim() ? parseMoney(balance) : undefined
    if (cents === null) return setError('Enter a valid balance')
    const account: Account = {
      id: existing?.id ?? newId(),
      name: name.trim(),
      institution: institution.trim() || undefined,
      kind,
      ownership: owner === 'joint' ? { type: 'joint' } : { type: 'personal', personId: owner },
      balance: cents,
      balanceAsOf: cents !== undefined ? asOf : undefined,
      archived,
    }
    if (await b.updateHousehold((h) => ({ ...h, accounts: upsertById(h.accounts, account) }))) onClose()
  }

  return (
    <Modal
      title={existing ? 'Edit account' : 'Add account'}
      onClose={onClose}
      footer={
        <>
          <span />
          <div className="row">
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" onClick={save} disabled={b.saving}>
              Save
            </button>
          </div>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Name">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Everyday – Alex" />
        </Field>
        <Field label="Bank (optional)">
          <input className="input" value={institution} onChange={(e) => setInstitution(e.target.value)} />
        </Field>
        <Field label="Type">
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as Account['kind'])}>
            {ACCOUNT_KINDS.map((k) => (
              <option key={k} value={k}>
                {ACCOUNT_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Whose account" group>
        <ChoiceGroup
          label="Owner"
          value={owner}
          onChange={setOwner}
          options={[...people.map((p) => ({ value: p.id, label: p.name })), { value: 'joint', label: '👫 Joint' }]}
        />
      </Field>
      <div className="form-grid">
        <Field label="Current balance (optional)" hint={kind === 'credit' ? 'Amount owed, as a positive number' : 'From your banking app'}>
          <MoneyInput value={balance} onChange={setBalance} />
        </Field>
        <Field label="Balance as of">
          <input className="input" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </Field>
      </div>
      {kind === 'offset' && (
        <Alert kind="info">
          Link this account to a loan on the Mortgage page, and hold goals in it (Goals → Edit) so your savings reduce mortgage interest.
        </Alert>
      )}
      {existing && (
        <label className="row small">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Archived (hide from pickers)
        </label>
      )}
      {(error || b.error) && <Alert>{error ?? b.error}</Alert>}
    </Modal>
  )
}

export function AccountsManager() {
  const b = useBudget()
  const { household } = b
  const [editing, setEditing] = useState<Account | 'new' | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const owners = [...household.people.map((p) => p.id), 'joint']
  const ownerOf = (a: Account) => (a.ownership.type === 'joint' ? 'joint' : a.ownership.personId)
  const visible = household.accounts.filter((a) => showArchived || !a.archived)

  return (
    <Card
      title="Accounts & cards"
      actions={
        <button className="btn btn-sm btn-primary" onClick={() => setEditing('new')}>
          + Add account
        </button>
      }
    >
      {visible.length === 0 ? (
        <EmptyState title="No accounts yet" />
      ) : (
        owners.map((owner) => {
          const list = visible.filter((a) => ownerOf(a) === owner)
          if (list.length === 0) return null
          return (
            <div key={owner}>
              <div className="tx-day">
                <PayerChip payerId={owner} people={household.people} />
              </div>
              {list.map((a) => (
                <button key={a.id} className="plan-row" onClick={() => setEditing(a)}>
                  <span className="tx-icon" aria-hidden>
                    {KIND_ICON[a.kind]}
                  </span>
                  <span className="tx-main">
                    <span className="tx-title">
                      {a.name} {a.archived && <span className="chip">Archived</span>}
                    </span>
                    <span className="tx-meta small muted">
                      {ACCOUNT_KIND_LABELS[a.kind]}
                      {a.institution && ` · ${a.institution}`}
                      {a.balanceAsOf && ` · as of ${a.balanceAsOf}`}
                    </span>
                  </span>
                  <span className="num">{a.balance !== undefined ? formatMoney(a.balance) : '—'}</span>
                </button>
              ))}
            </div>
          )
        })
      )}
      <label className="row small" style={{ marginTop: 10 }}>
        <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
      </label>
      {editing && <AccountForm existing={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </Card>
  )
}
