import { useState } from 'react'
import { MoneyInput } from '../components/inputs'
import { Alert, Card, EmptyState, Field, Modal, Money, OwnershipBadge, Progress } from '../components/ui'
import { addMonthsYM, monthLabel, monthOf } from '../domain/dates'
import { formatMoney, parseMoney, sum } from '../domain/money'
import { amountInMonth } from '../domain/recurrence'
import type { Bucket } from '../domain/schema'
import { useBudget } from '../state/budget'

function GoalForm({ bucket, onClose }: { bucket: Bucket; onClose: () => void }) {
  const b = useBudget()
  const [target, setTarget] = useState(bucket.target ? (bucket.target / 100).toFixed(2) : '')
  const [targetDate, setTargetDate] = useState(bucket.targetDate ?? '')
  const [opening, setOpening] = useState((bucket.openingBalance / 100).toFixed(2))
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    const t = target.trim() ? parseMoney(target) : undefined
    const o = parseMoney(opening || '0')
    if (t === null || o === null) return setError('Enter valid amounts')
    const ok = await b.updateHousehold((h) => ({
      ...h,
      buckets: h.buckets.map((x) =>
        x.id === bucket.id ? { ...x, target: t ?? undefined, targetDate: targetDate || undefined, openingBalance: o } : x,
      ),
    }))
    if (ok) onClose()
  }

  return (
    <Modal
      title={bucket.name}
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
        <Field label="Target amount">
          <MoneyInput value={target} onChange={setTarget} />
        </Field>
        <Field label="Target date">
          <input className="input" type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
        </Field>
        <Field label="Balance at start of FY" hint="What was already saved before this FY">
          <MoneyInput value={opening} onChange={setOpening} />
        </Field>
      </div>
      {error && <Alert>{error}</Alert>}
    </Modal>
  )
}

export function GoalsPage() {
  const b = useBudget()
  const { household, plan, months, transactions, ctx, today } = b
  const [editing, setEditing] = useState<Bucket | null>(null)
  const buckets = household.buckets.filter((x) => !x.archived && x.kind !== 'spending')

  if (buckets.length === 0) return <EmptyState title="No savings buckets" />

  return (
    <>
      <div className="page-header">
        <h1>Savings goals</h1>
      </div>
      <div className="grid grid-2">
        {buckets.map((bucket) => {
          const saved = sum(transactions.filter((t) => t.type === 'savings' && t.bucketId === bucket.id).map((t) => t.amount))
          const balance = bucket.openingBalance + saved
          const allocations = plan.allocations.filter((a) => a.bucketId === bucket.id)
          const plannedFy = sum(months.flatMap((m) => allocations.map((a) => amountInMonth(a, m))))
          const monthly = Math.round(plannedFy / 12)
          const remaining = bucket.target ? bucket.target - balance : 0
          const monthsToGo = bucket.target && monthly > 0 && remaining > 0 ? Math.ceil(remaining / monthly) : null
          return (
            <Card
              key={bucket.id}
              title={
                <span className="row">
                  <span className="dot" style={{ background: bucket.colour }} />
                  <h2>{bucket.name}</h2>
                </span>
              }
              actions={
                <button className="btn btn-sm" onClick={() => setEditing(bucket)}>
                  Edit goal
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
                  <span>Saved this FY {formatMoney(saved, { cents: false })}</span>
                  <span>· Plan {formatMoney(monthly, { cents: false })}/month</span>
                </div>
                {bucket.target &&
                  (remaining <= 0 ? (
                    <span className="pos small">Goal reached 🎉</span>
                  ) : monthsToGo ? (
                    <span className="small">
                      On plan, reached around <strong>{monthLabel(addMonthsYM(monthOf(today), monthsToGo), 'long')}</strong>
                      {bucket.targetDate && ` (target ${monthLabel(monthOf(bucket.targetDate), 'long')})`}
                    </span>
                  ) : (
                    <span className="small muted">Add an allocation on the Plan page to project a completion date.</span>
                  ))}
              </div>
            </Card>
          )
        })}
      </div>
      {editing && <GoalForm bucket={editing} onClose={() => setEditing(null)} />}
    </>
  )
}
