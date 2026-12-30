import { useState } from 'react'
import { accountLabel } from '../components/accountMeta'
import { bucketIcon } from '../components/icons'
import { MoneyInput, OwnershipPicker } from '../components/inputs'
import { Alert, Card, EmptyState, Field, Modal, Money, OwnershipBadge, Progress } from '../components/ui'
import { addMonthsYM, monthLabel, monthOf } from '../domain/dates'
import { PERSON_COLOURS } from '../domain/defaults'
import { formatMoney, parseMoney, sum } from '../domain/money'
import { newId, upsertById } from '../domain/records'
import { amountInMonth } from '../domain/recurrence'
import { BUCKET_KINDS, type Bucket, type Ownership } from '../domain/schema'
import { useBudget } from '../state/budget'

const KIND_LABELS: Record<Bucket['kind'], string> = {
  savings: 'Savings goal',
  investment: 'Investment',
  spending: 'Spending budget',
}
const COLOURS = ['#10b981', '#6366f1', '#0ea5e9', '#8b5cf6', '#f59e0b', '#ec4899', '#14b8a6', '#ef4444', ...PERSON_COLOURS]

function GoalForm({ existing, onClose }: { existing?: Bucket; onClose: () => void }) {
  const b = useBudget()
  const { household } = b
  const [name, setName] = useState(existing?.name ?? '')
  const [kind, setKind] = useState<Bucket['kind']>(existing?.kind ?? 'savings')
  const [ownership, setOwnership] = useState<Ownership>(existing?.ownership ?? { type: 'joint', split: { method: 'household-default' } })
  const [accountId, setAccountId] = useState(existing?.accountId ?? '')
  const [target, setTarget] = useState(existing?.target ? (existing.target / 100).toFixed(2) : '')
  const [targetDate, setTargetDate] = useState(existing?.targetDate ?? '')
  const [opening, setOpening] = useState(((existing?.openingBalance ?? 0) / 100).toFixed(2))
  const [colour, setColour] = useState(existing?.colour ?? COLOURS[household.buckets.length % COLOURS.length])
  const [archived, setArchived] = useState(existing?.archived ?? false)
  const [error, setError] = useState<string | null>(null)
  const accounts = household.accounts.filter((a) => !a.archived || a.id === accountId)

  const save = async () => {
    if (!name.trim()) return setError('Give the goal a name')
    const t = target.trim() ? parseMoney(target) : undefined
    const o = parseMoney(opening || '0')
    if (t === null || o === null) return setError('Enter valid amounts')
    const bucket: Bucket = {
      id: existing?.id ?? newId(),
      name: name.trim(),
      kind,
      ownership,
      target: t,
      targetDate: targetDate || undefined,
      openingBalance: o,
      colour,
      accountId: accountId || undefined,
      archived,
    }
    if (await b.updateHousehold((h) => ({ ...h, buckets: upsertById(h.buckets, bucket) }))) onClose()
  }

  return (
    <Modal
      title={existing ? `Edit ${existing.name}` : 'New goal'}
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
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Japan trip" />
        </Field>
        <Field label="Type">
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as Bucket['kind'])}>
            {BUCKET_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Held in account" hint="Choose an offset account to reduce mortgage interest">
          <select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">— Not specified —</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {accountLabel(a)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Whose goal" group>
        <OwnershipPicker value={ownership} onChange={setOwnership} people={household.people} jointLabel="👫 Shared" />
      </Field>
      <div className="form-grid">
        <Field label="Target amount (optional)">
          <MoneyInput value={target} onChange={setTarget} />
        </Field>
        <Field label="Target date (optional)">
          <input className="input" type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
        </Field>
        <Field label="Already saved" hint="Balance before this financial year">
          <MoneyInput value={opening} onChange={setOpening} />
        </Field>
      </div>
      <Field label="Colour" group>
        <div className="choice-group">
          {COLOURS.map((c) => (
            <button
              key={c}
              type="button"
              className="colour-swatch"
              aria-label={`Colour ${c}`}
              aria-pressed={c === colour}
              style={{ background: c }}
              onClick={() => setColour(c)}
            />
          ))}
        </div>
      </Field>
      {existing && (
        <label className="row small">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Archived (hide from pickers)
        </label>
      )}
      {(error || b.error) && <Alert>{error ?? b.error}</Alert>}
    </Modal>
  )
}

export function GoalsPage() {
  const b = useBudget()
  const { household, plan, months, actuals, ctx, today } = b
  const [editing, setEditing] = useState<Bucket | 'new' | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const buckets = household.buckets.filter((x) => (showArchived || !x.archived) && b.goalVisible(x))
  const hiddenByFilters = household.buckets.some((x) => (showArchived || !x.archived) && !b.goalVisible(x))
  const loanFor = (accountId?: string) => household.loans.find((l) => !l.archived && accountId && l.offsetAccountIds.includes(accountId))

  return (
    <>
      <div className="page-header">
        <h1>Goals</h1>
        <button className="btn btn-primary" onClick={() => setEditing('new')}>
          + New goal
        </button>
      </div>
      {buckets.length === 0 ? (
        <Card>
          {hiddenByFilters ? (
            <EmptyState title="No goals match the filters" />
          ) : (
            <EmptyState title="No goals yet">Create a goal for anything you’re saving towards.</EmptyState>
          )}
        </Card>
      ) : (
        <div className="grid grid-2">
          {buckets.map((bucket) => {
            const saved = sum(actuals.filter((t) => t.type === 'savings' && t.bucketId === bucket.id).map((t) => t.amount))
            const balance = bucket.openingBalance + saved
            const plannedFy = sum(
              months.flatMap((m) => plan.allocations.filter((a) => a.bucketId === bucket.id).map((a) => amountInMonth(a, m))),
            )
            const monthly = Math.round(plannedFy / 12)
            const remaining = bucket.target ? bucket.target - balance : 0
            const monthsToGo = bucket.target && monthly > 0 && remaining > 0 ? Math.ceil(remaining / monthly) : null
            const account = household.accounts.find((a) => a.id === bucket.accountId)
            const loan = loanFor(bucket.accountId)
            return (
              <Card
                key={bucket.id}
                title={
                  <span className="row">
                    <span aria-hidden>{bucketIcon(bucket)}</span>
                    <h2>{bucket.name}</h2>
                    {bucket.archived && <span className="chip">Archived</span>}
                  </span>
                }
                actions={
                  <button className="btn btn-sm" onClick={() => setEditing(bucket)}>
                    Edit
                  </button>
                }
              >
                <div className="stack">
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <span className="stat-value">
                      <Money cents={balance} />
                    </span>
                    {bucket.target && <span className="muted">of {formatMoney(bucket.target, { cents: false })}</span>}
                  </div>
                  {bucket.target ? <Progress value={balance / bucket.target} colour={bucket.colour} /> : null}
                  <div className="row small muted">
                    <OwnershipBadge ownership={bucket.ownership} people={household.people} ctx={ctx} />
                    <span>{KIND_LABELS[bucket.kind]}</span>
                    {bucket.kind !== 'spending' && <span>· saved this FY {formatMoney(saved, { cents: false })}</span>}
                    <span>· plan {formatMoney(monthly, { cents: false })}/month</span>
                  </div>
                  {account && (
                    <div className="small">
                      Held in <strong>{accountLabel(account)}</strong>
                      {loan && (
                        <span className="pos">
                          {' '}
                          · offsetting {loan.name}, saving ≈ {formatMoney(Math.round((balance * loan.annualRatePct) / 100 / 12))}/month interest
                        </span>
                      )}
                    </div>
                  )}
                  {bucket.target &&
                    (remaining <= 0 ? (
                      <span className="pos small">Goal reached 🎉</span>
                    ) : monthsToGo ? (
                      <span className="small">
                        On plan, reached around <strong>{monthLabel(addMonthsYM(monthOf(today), monthsToGo), 'long')}</strong>
                        {bucket.targetDate && ` (target ${monthLabel(monthOf(bucket.targetDate), 'long')})`}
                      </span>
                    ) : (
                      <span className="small muted">Add a regular savings transfer to project a completion date.</span>
                    ))}
                </div>
              </Card>
            )
          })}
        </div>
      )}
      <label className="row small">
        <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived goals
      </label>
      {editing && <GoalForm existing={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  )
}
