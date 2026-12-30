import { useState } from 'react'
import { formatDate } from '../domain/dates'
import type { SeriesSummary } from '../domain/insights'
import { formatMoney, parseMoney } from '../domain/money'
import { newId } from '../domain/records'
import { FREQUENCY_LABELS } from '../domain/recurrence'
import { SERIES_LABEL, type ScheduledEntry } from '../domain/scheduled'
import type { Allocation, IncomeSource, RecurringItem, TransferSeries } from '../domain/schema'
import { useBudget } from '../state/budget'
import { accountLabel } from './accountMeta'
import { AllocationForm, IncomeForm, RecurringForm, TransferForm } from './forms'
import { MoneyInput } from './inputs'
import { LoanForm } from './LoanForm'
import { OccurrenceDialog } from './OccurrenceDialog'
import { Alert, Field, Modal, OwnershipBadge, PayerChip } from './ui'

type Action = null | 'edit' | 'change' | 'end'

/** Everything about one recurring series: details, amount history, upcoming/past occurrences and quick actions. */
export function SeriesDetail({ summary, icon, onClose }: { summary: SeriesSummary; icon: string; onClose: () => void }) {
  const b = useBudget()
  const { household, today, ctx } = b
  const { kind, item } = summary
  const [action, setAction] = useState<Action>(null)
  const [occurrence, setOccurrence] = useState<ScheduledEntry | null>(null)
  const [amount, setAmount] = useState((summary.amount / 100).toFixed(2))
  const [from, setFrom] = useState(summary.next ?? today)
  const [endAfter, setEndAfter] = useState(today)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const entries = b.scheduled.filter((e) => e.kind === kind && e.itemId === item.id)
  const upcoming = entries.filter((e) => e.date > today).slice(0, 6)
  const past = entries.filter((e) => e.date <= today).slice(-6).reverse()
  const firstFrom = (date: string) => entries.find((e) => e.originalDate >= date)
  const loan = summary.loanId ? household.loans.find((l) => l.id === summary.loanId) : undefined
  const account = (id?: string) => household.accounts.find((a) => a.id === id)
  const category = household.categories.find((c) => c.id === (item as RecurringItem | IncomeSource).categoryId)
  const goal = kind === 'allocations' ? household.buckets.find((x) => x.id === (item as Allocation).bucketId) : undefined
  const ownership = kind === 'incomes' ? undefined : kind === 'transfers' ? undefined : (item as RecurringItem | Allocation).ownership

  if (occurrence) return <OccurrenceDialog entry={occurrence} onClose={() => setOccurrence(null)} />
  if (action === 'edit') {
    const close = () => setAction(null)
    if (loan) return <LoanForm existing={loan} onClose={close} />
    if (kind === 'incomes') return <IncomeForm existing={item as IncomeSource} onClose={close} />
    if (kind === 'recurring') return <RecurringForm existing={item as RecurringItem} onClose={close} />
    if (kind === 'transfers') return <TransferForm existing={item as TransferSeries} onClose={close} />
    return <AllocationForm existing={item as Allocation} onClose={close} />
  }

  const done = (ok: boolean, msg?: string) => {
    if (ok) {
      setAction(null)
      setError(null)
      if (msg) setMessage(msg)
      else onClose()
    }
  }
  const changeAmount = async () => {
    const cents = parseMoney(amount)
    if (cents === null || cents < 0) return setError('Enter a valid amount')
    const entry = firstFrom(from)
    if (!entry) return setError('No occurrence on or after that date in this financial year')
    done(await b.editFollowing(entry, { amount: cents }))
  }
  const end = async () => {
    if (item.schedule.endDate && item.schedule.endDate <= endAfter) return setError(`It already ends on ${formatDate(item.schedule.endDate)}`)
    if (confirm(`Stop “${summary.name}” after ${formatDate(endAfter)}?`)) done(await b.endSeries(kind, item.id, summary.fy, endAfter))
  }
  const skipNext = async () => {
    const next = entries.find((e) => e.date >= today && !e.skipped)
    if (!next) return setError('Nothing upcoming to skip')
    done(await b.editOccurrence(next, { ...(item.exceptions?.[next.originalDate] ?? {}), skip: true }), `Skipped ${formatDate(next.date)}`)
  }
  const duplicate = async () => {
    const copy = { ...item, id: newId(), exceptions: undefined, copiedFrom: undefined, createdAt: undefined, createdBy: undefined }
    if ('name' in copy) (copy as { name: string }).name = `${summary.name} (copy)`
    done(await b.savePlanItem(kind, copy as never, summary.fy), 'Duplicated – find the copy in the list')
  }
  const remove = async () => {
    if (loan) return setError('This series belongs to a loan – edit the loan or untick “Count repayments” instead')
    if (confirm(`Delete the whole “${summary.name}” series, including past occurrences?`)) done(await b.deletePlanItem(kind, item.id))
  }

  const occRow = (e: ScheduledEntry) => (
    <button key={e.key} className="plan-row" onClick={() => setOccurrence(e)}>
      <span className="tx-main">
        <span className="tx-title">{formatDate(e.date)}</span>
        <span className="tx-meta small muted">
          {e.skipped && <span className="chip">Skipped</span>}
          {e.edited && <span className="chip">Changed</span>}
          {e.date !== e.originalDate && <span>moved from {formatDate(e.originalDate)}</span>}
        </span>
      </span>
      <span className={`num ${e.skipped ? 'muted' : ''}`} style={e.skipped ? { textDecoration: 'line-through' } : undefined}>
        {formatMoney(e.amount)}
      </span>
    </button>
  )

  return (
    <Modal title={`${icon} ${summary.name}`} onClose={onClose}>
      <div className="stack" style={{ gap: 6 }}>
        <div className="row small muted">
          <span>{SERIES_LABEL[kind]}</span>
          <span>· {FREQUENCY_LABELS[item.schedule.frequency]}</span>
          <span>· {formatMoney(summary.amount)}</span>
          <span>· from {formatDate(item.schedule.startDate)}</span>
          {item.schedule.endDate && <span>· until {formatDate(item.schedule.endDate)}</span>}
        </div>
        <div className="row small">
          {ownership && <OwnershipBadge ownership={ownership} people={household.people} ctx={ctx} />}
          {kind !== 'transfers' && (
            <span className="row" style={{ gap: 4 }}>
              {kind === 'incomes' ? 'to' : kind === 'allocations' ? 'from' : 'paid by'} <PayerChip payerId={summary.payer} people={household.people} />
            </span>
          )}
          {category && <span className="chip">{category.name}</span>}
          {goal && <span className="chip">Goal: {goal.name}</span>}
          {kind === 'transfers' && (
            <span>
              {account((item as TransferSeries).fromAccountId)?.name} → {account((item as TransferSeries).toAccountId)?.name}
            </span>
          )}
          {kind !== 'transfers' && account((item as RecurringItem).accountId) && <span>· {accountLabel(account((item as RecurringItem).accountId)!)}</span>}
          {item.estimate && <span className="chip">Estimate</span>}
          {loan && <span className="chip">🏠 {loan.name}</span>}
        </div>
        <div className="row small">
          <span>
            ≈ <strong>{formatMoney(summary.monthly, { cents: false })}</strong>/month
          </span>
          <span>
            · <strong>{formatMoney(summary.annual, { cents: false })}</strong>/year
          </span>
          {summary.next && <span>· next {formatDate(summary.next)}</span>}
        </div>
      </div>

      {summary.history.length > 1 && (
        <div className="stack" style={{ gap: 4 }}>
          <div className="tx-day">Amount history</div>
          {summary.history.map((h) => (
            <div key={h.from} className="row small" style={{ justifyContent: 'space-between' }}>
              <span>from {formatDate(h.from)}</span>
              <span className="num">{formatMoney(h.amount)}</span>
            </div>
          ))}
        </div>
      )}

      {message && <Alert kind="info">{message}</Alert>}
      {error && <Alert>{error}</Alert>}

      <div className="scope-buttons">
        <button className="btn btn-primary btn-sm" onClick={() => setAction('edit')}>
          {loan ? 'Edit loan' : 'Edit details'}
        </button>
        {!loan && (
          <button className="btn btn-sm" onClick={() => setAction(action === 'change' ? null : 'change')}>
            Change amount from…
          </button>
        )}
        <button className="btn btn-sm" disabled={b.saving} onClick={skipNext}>
          Skip next
        </button>
        {!loan && (
          <button className="btn btn-sm" onClick={() => setAction(action === 'end' ? null : 'end')}>
            End…
          </button>
        )}
        {!loan && (
          <button className="btn btn-sm" disabled={b.saving} onClick={duplicate}>
            Duplicate
          </button>
        )}
        <button className="btn btn-sm btn-danger" disabled={b.saving} onClick={remove}>
          Delete
        </button>
      </div>

      {action === 'change' && (
        <div className="form-grid">
          <Field label="New amount">
            <MoneyInput value={amount} onChange={setAmount} />
          </Field>
          <Field label="From" hint="Earlier occurrences keep the old amount">
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <div className="field" style={{ justifyContent: 'flex-end' }}>
            <button className="btn btn-primary" disabled={b.saving} onClick={changeAmount}>
              Apply
            </button>
          </div>
        </div>
      )}
      {action === 'end' && (
        <div className="form-grid">
          <Field label="Last date it should happen on or before">
            <input className="input" type="date" value={endAfter} onChange={(e) => setEndAfter(e.target.value)} />
          </Field>
          <div className="field" style={{ justifyContent: 'flex-end' }}>
            <button className="btn btn-danger" disabled={b.saving} onClick={end}>
              End series
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-2" style={{ gap: 8 }}>
        <div>
          <div className="tx-day">Upcoming</div>
          {upcoming.length ? upcoming.map(occRow) : <div className="small muted">None this financial year</div>}
        </div>
        <div>
          <div className="tx-day">Recent</div>
          {past.length ? past.map(occRow) : <div className="small muted">None yet</div>}
        </div>
      </div>
      <span className="small muted">Tap an occurrence to change or skip just that one.</span>
    </Modal>
  )
}
