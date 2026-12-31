import { useState } from 'react'
import { formatDate } from '../domain/dates'
import { formatMoney, parseMoney } from '../domain/money'
import { FREQUENCY_LABELS } from '../domain/recurrence'
import { defaultPayer, SERIES_LABEL, seriesAmount, seriesName, seriesOwnership, type ScheduledEntry, type SeriesItem } from '../domain/scheduled'
import type { Allocation, IncomeSource, OccurrenceException, Ownership, RecurringItem, TransferSeries } from '../domain/schema'
import { useBudget } from '../state/budget'
import { AccountSelect } from './EntryForm'
import { AllocationForm, CategorySelect, IncomeForm, RecurringForm, TransferForm } from './forms'
import { MoneyInput, OwnershipPicker, PayerPicker } from './inputs'
import { Alert, Field, Modal } from './ui'

/**
 * Manage one occurrence of a scheduled series, Outlook-style:
 * change just this one, this and following, or the whole series; skip it; or stop / delete the series.
 */
export function OccurrenceDialog({ entry, onClose }: { entry: ScheduledEntry; onClose: () => void }) {
  const b = useBudget()
  const { household } = b
  const item = (b.plans[entry.fy]?.[entry.kind] as SeriesItem[] | undefined)?.find((x) => x.id === entry.itemId)
  const [amount, setAmount] = useState((entry.amount / 100).toFixed(2))
  const [date, setDate] = useState(entry.date)
  const [paidBy, setPaidBy] = useState(entry.tx.paidBy)
  const [note, setNote] = useState(entry.tx.notes ?? '')
  const [categoryId, setCategoryId] = useState(entry.tx.categoryId ?? '')
  const [accountId, setAccountId] = useState(entry.tx.accountId ?? '')
  const [ownership, setOwnership] = useState<Ownership>(entry.tx.ownership)
  const [error, setError] = useState<string | null>(null)
  const [editingSeries, setEditingSeries] = useState(false)

  if (!item) return null
  if (editingSeries) {
    const close = () => {
      setEditingSeries(false)
      onClose()
    }
    if (entry.kind === 'incomes') return <IncomeForm existing={item as IncomeSource} onClose={close} />
    if (entry.kind === 'recurring') return <RecurringForm existing={item as RecurringItem} onClose={close} />
    if (entry.kind === 'transfers') return <TransferForm existing={item as TransferSeries} onClose={close} />
    return <AllocationForm existing={item as Allocation} onClose={close} />
  }

  const name = seriesName(entry.kind, item, household)
  const basePayer = defaultPayer(entry.kind, item)
  const baseAmount = seriesAmount(entry.kind, item)
  const isPast = entry.date <= b.today
  const hasCategory = entry.kind === 'incomes' || entry.kind === 'recurring'
  const hasOwnership = entry.kind === 'recurring' || entry.kind === 'allocations'
  const baseCategory = (item as RecurringItem | IncomeSource).categoryId ?? ''
  const baseAccount = entry.kind === 'transfers' ? (item as TransferSeries).fromAccountId : ((item as RecurringItem).accountId ?? '')
  const baseOwnership = seriesOwnership(entry.kind, item)
  const sameOwner = JSON.stringify(ownership) === JSON.stringify(baseOwnership)
  const fieldsPatch = {
    ...(hasCategory && categoryId ? { categoryId } : {}),
    accountId,
    ...(hasOwnership ? { ownership } : {}),
  }

  const read = () => {
    const cents = parseMoney(amount)
    if (cents === null || cents < 0) {
      setError('Enter a valid amount')
      return null
    }
    setError(null)
    return cents
  }
  const done = (ok: boolean) => ok && onClose()

  const saveThis = async () => {
    const cents = read()
    if (cents === null) return
    const ex: OccurrenceException = {
      ...(cents !== baseAmount ? { amount: cents } : {}),
      ...(date !== entry.originalDate ? { date } : {}),
      ...(paidBy !== basePayer ? { paidBy } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(hasCategory && categoryId && categoryId !== baseCategory ? { categoryId } : {}),
      ...(accountId !== baseAccount ? { accountId } : {}),
      ...(hasOwnership && !sameOwner ? { ownership } : {}),
    }
    done(await b.editOccurrence(entry, Object.keys(ex).length ? ex : null))
  }
  const saveFollowing = async () => {
    const cents = read()
    if (cents === null) return
    done(await b.editFollowing(entry, { amount: cents, paidBy, ...fieldsPatch, ...(date !== entry.originalDate ? { date } : {}) }))
  }
  const saveAll = async () => {
    const cents = read()
    if (cents === null) return
    const ok = await b.editSeries(entry, { amount: cents, paidBy, ...fieldsPatch })
    done(ok && (!entry.edited || (await b.editOccurrence(entry, null))))
  }

  const payerLabel = entry.kind === 'incomes' ? 'Received by' : entry.kind === 'recurring' ? 'Paid by' : 'Whose money'

  return (
    <Modal title={`🔁 ${name}`} onClose={onClose}>
      <div className="stack">
        <div className="small muted">
          {SERIES_LABEL[entry.kind]} · {FREQUENCY_LABELS[item.schedule.frequency]} · {formatMoney(baseAmount)} · since{' '}
          {formatDate(item.schedule.startDate)}
          {item.schedule.endDate && ` · until ${formatDate(item.schedule.endDate)}`}
        </div>
        <Alert kind="info">
          {entry.skipped
            ? `Skipped – the ${formatDate(entry.originalDate)} occurrence is not counted.`
            : isPast
              ? `Counted as happened on ${formatDate(entry.date)}. Change it below if it was different.`
              : `Scheduled for ${formatDate(entry.date)}.`}
        </Alert>

        {entry.skipped ? (
          <div className="row">
            <button className="btn btn-primary" disabled={b.saving} onClick={async () => done(await b.editOccurrence(entry, null))}>
              Restore this occurrence
            </button>
          </div>
        ) : (
          <>
            <div className="form-grid">
              <Field label="Amount">
                <MoneyInput value={amount} onChange={setAmount} required />
              </Field>
              <Field label="Date">
                <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
            </div>
            <Field label={payerLabel} group>
              <PayerPicker
                value={paidBy}
                onChange={setPaidBy}
                people={household.people}
                label={payerLabel}
                allowJoint={entry.kind !== 'incomes'}
              />
            </Field>
            <div className="form-grid">
              {hasCategory && (
                <Field label={entry.kind === 'incomes' ? 'Kind of income' : 'Category'}>
                  <CategorySelect
                    value={categoryId}
                    onChange={setCategoryId}
                    categories={household.categories.filter((c) => (c.kind === (entry.kind === 'incomes' ? 'income' : 'expense') && !c.archived) || c.id === categoryId)}
                  />
                </Field>
              )}
              <Field label={entry.kind === 'incomes' ? 'Paid into account' : 'From account'}>
                <AccountSelect value={accountId} onChange={setAccountId} placeholder="—" />
              </Field>
            </div>
            {hasOwnership && (
              <Field label={entry.kind === 'recurring' ? 'Whose cost' : 'Counts as whose savings'} group>
                <OwnershipPicker value={ownership} onChange={setOwnership} people={household.people} jointLabel="👫 Shared" />
              </Field>
            )}
            <Field label="Note for this occurrence">
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            {(error || b.error) && <Alert>{error ?? b.error}</Alert>}
            <div className="stack" style={{ gap: 6 }}>
              <span className="small muted">Save changes to…</span>
              <div className="scope-buttons">
                <button className="btn btn-primary" disabled={b.saving} onClick={saveThis}>
                  This one
                </button>
                <button className="btn" disabled={b.saving} onClick={saveFollowing}>
                  This & following
                </button>
                <button className="btn" disabled={b.saving} onClick={saveAll}>
                  All occurrences
                </button>
              </div>
            </div>
          </>
        )}

        <hr className="divider" />
        <div className="scope-buttons">
          {!entry.skipped && (
            <button
              className="btn btn-danger"
              disabled={b.saving}
              onClick={async () => done(await b.editOccurrence(entry, { skip: true }))}
            >
              Skip this one
            </button>
          )}
          <button
            className="btn btn-danger"
            disabled={b.saving}
            onClick={async () =>
              confirm(`Stop "${name}" from ${formatDate(entry.originalDate)} onwards?`) && done(await b.deleteFollowing(entry))
            }
          >
            Delete this & following
          </button>
          <button
            className="btn btn-danger"
            disabled={b.saving}
            onClick={async () =>
              confirm(`Delete the whole "${name}" series, including past occurrences?`) && done(await b.deleteWholeSeries(entry))
            }
          >
            Delete series
          </button>
        </div>
        <button className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setEditingSeries(true)}>
          Edit series details (name, schedule, notes)…
        </button>
      </div>
    </Modal>
  )
}
