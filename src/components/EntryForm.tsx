import { useState, type FormEvent } from 'react'
import { fyOf } from '../domain/dates'
import { parseMoney, formatMoney } from '../domain/money'
import { newId } from '../domain/records'
import { FREQUENCY_LABELS } from '../domain/recurrence'
import {
  FREQUENCIES,
  JOINT_PAYER,
  type Frequency,
  type Ownership,
  type SplitRule,
  type Transaction,
  type TransactionType,
} from '../domain/schema'
import { describeSplit, splitAmount } from '../domain/splits'
import { useBudget } from '../state/budget'
import { accountLabel } from './accountMeta'
import { bucketIcon, categoryIcon } from './icons'
import { ChoiceGroup, MoneyInput, PayerPicker, SplitSelect } from './inputs'
import { Alert, Field, Modal } from './ui'

export type Repeat = Frequency | 'none'

const MODES: Array<{ value: TransactionType; icon: string; label: string; hint: string }> = [
  { value: 'expense', icon: '💸', label: 'Expense', hint: 'Money spent' },
  { value: 'income', icon: '💰', label: 'Income', hint: 'Money received' },
  { value: 'savings', icon: '🏦', label: 'Savings', hint: 'Put towards a goal' },
  { value: 'transfer', icon: '↔️', label: 'Transfer', hint: 'Between accounts' },
]

/**
 * Add or edit a one-off entry, or (with "Repeats") create a scheduled series whose occurrences are assumed to happen.
 */
export function EntryForm({
  existing,
  onClose,
  defaultRepeat = 'none',
}: {
  existing?: Transaction
  onClose: () => void
  defaultRepeat?: Repeat
}) {
  const b = useBudget()
  const { household, me } = b
  const people = household.people
  const meId = me?.id ?? people[0]?.id ?? ''

  const [mode, setMode] = useState<TransactionType>(existing?.type ?? 'expense')
  const [amount, setAmount] = useState(existing ? (existing.amount / 100).toFixed(2) : '')
  const [date, setDate] = useState(existing?.date ?? b.today)
  const [description, setDescription] = useState(existing?.description ?? '')
  const [categoryId, setCategoryId] = useState(existing?.categoryId ?? '')
  const [bucketId, setBucketId] = useState(existing?.bucketId ?? '')
  const [paidBy, setPaidBy] = useState(existing?.paidBy ?? meId)
  const defaultAccountFor = (payer: string) => {
    const owned = household.accounts.filter(
      (a) => !a.archived && (payer === JOINT_PAYER ? a.ownership.type === 'joint' : a.ownership.type === 'personal' && a.ownership.personId === payer),
    )
    return (owned.find((a) => a.kind === 'everyday') ?? owned[0])?.id ?? ''
  }
  const [accountId, setAccountId] = useState(existing ? (existing.accountId ?? '') : defaultAccountFor(meId))
  const [accountTouched, setAccountTouched] = useState(!!existing)
  const [toAccountId, setToAccountId] = useState(existing?.toAccountId ?? '')
  const [forWhom, setForWhom] = useState<string>(
    existing ? (existing.ownership.type === 'joint' ? 'joint' : existing.ownership.personId) : 'joint',
  )
  const [split, setSplit] = useState<SplitRule>(
    existing?.ownership.type === 'joint' ? existing.ownership.split : { method: 'household-default' },
  )
  const [repeat, setRepeat] = useState<Repeat>(defaultRepeat)
  const [endDate, setEndDate] = useState('')
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [showMore, setShowMore] = useState(!!existing?.notes)
  const [error, setError] = useState<string | null>(null)

  const changeMode = (m: TransactionType) => {
    setMode(m)
    setCategoryId('')
    setError(null)
    if (m === 'income' && paidBy === JOINT_PAYER) changePayer(meId)
  }
  const changePayer = (p: string) => {
    setPaidBy(p)
    if (!accountTouched) setAccountId(defaultAccountFor(p))
  }
  const changeAccount = (id: string) => {
    setAccountId(id)
    setAccountTouched(true)
  }

  // Savings and income count for whoever moved/received the money (or jointly when it's joint money).
  const ownership: Ownership =
    mode === 'expense'
      ? forWhom === 'joint'
        ? { type: 'joint', split }
        : { type: 'personal', personId: forWhom }
      : paidBy === JOINT_PAYER
        ? { type: 'joint', split: { method: 'household-default' } }
        : { type: 'personal', personId: paidBy }

  const categories = household.categories.filter((c) => !c.archived && c.kind === (mode === 'income' ? 'income' : 'expense'))
  const groups = [...new Set(categories.map((c) => c.group))]
  const goals = household.buckets.filter((x) => !x.archived && x.kind !== 'spending')
  const cents = parseMoney(amount)
  const personName = (id: string) => (id === JOINT_PAYER ? 'Joint account' : (people.find((p) => p.id === id)?.name ?? ''))

  const summary = (() => {
    if (!cents || cents <= 0) return null
    if (mode === 'expense' && forWhom === 'joint' && b.splitsOn) {
      const shares = splitAmount(cents, ownership, b.ctx)
      return `Shared ${describeSplit(split, people, b.ctx)}: ${people.map((p) => `${p.name} ${formatMoney(shares[p.id] ?? 0)}`).join(', ')}`
    }
    if (mode === 'savings') return `Counts as ${paidBy === JOINT_PAYER ? 'a joint' : `${personName(paidBy)}’s`} contribution`
    return null
  })()

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!cents || cents <= 0) return setError('Enter an amount greater than zero')
    if ((mode === 'expense' || mode === 'income') && !categoryId) return setError('Pick what it was for')
    if (mode === 'savings' && !bucketId) return setError('Pick a goal')
    if (mode === 'transfer') {
      if (!accountId || !toAccountId) return setError('Choose both accounts')
      if (accountId === toAccountId) return setError('Choose two different accounts')
    }
    const catName = household.categories.find((c) => c.id === categoryId)?.name
    const goalName = household.buckets.find((x) => x.id === bucketId)?.name
    const accName = (id: string) => household.accounts.find((a) => a.id === id)?.name ?? ''
    const name =
      description.trim() ||
      (mode === 'savings' ? `To ${goalName}` : mode === 'transfer' ? `${accName(accountId)} → ${accName(toAccountId)}` : catName) ||
      'Entry'

    if (repeat !== 'none') {
      const schedule = { frequency: repeat, startDate: date, ...(endDate ? { endDate } : {}) }
      const fy = fyOf(date, household.settings.fyStartMonth)
      const base = { id: newId(), schedule, accountId: accountId || undefined, notes: notes.trim() || undefined }
      let ok: boolean
      if (mode === 'income') {
        if (paidBy === JOINT_PAYER) return setError('Choose who receives this regular income')
        ok = await b.savePlanItem('incomes', { ...base, personId: paidBy, name, netAmount: cents, categoryId }, fy)
      } else if (mode === 'expense') {
        ok = await b.savePlanItem('recurring', { ...base, name, categoryId, amount: cents, ownership, paidBy }, fy)
      } else if (mode === 'savings') {
        ok = await b.savePlanItem('allocations', { ...base, bucketId, amount: cents, ownership, paidBy, notes: description.trim() || undefined }, fy)
      } else {
        ok = await b.savePlanItem('transfers', { ...base, name, amount: cents, fromAccountId: accountId, toAccountId, paidBy }, fy)
      }
      if (ok) onClose()
      return
    }

    const ok = await b.saveTransaction(
      {
        ...existing,
        id: existing?.id ?? newId(),
        date,
        type: mode,
        amount: cents,
        description: name,
        categoryId: mode === 'expense' || mode === 'income' ? categoryId : undefined,
        bucketId: mode === 'savings' ? bucketId : undefined,
        accountId: accountId || undefined,
        toAccountId: mode === 'transfer' ? toAccountId : undefined,
        paidBy,
        ownership,
        recurringId: undefined,
        notes: notes.trim() || undefined,
      },
      existing,
    )
    if (ok) onClose()
  }

  const remove = async () => {
    if (existing && confirm('Delete this entry?') && (await b.deleteTransaction(existing))) onClose()
  }

  return (
    <Modal title={existing ? 'Edit entry' : defaultRepeat !== 'none' ? 'New recurring item' : 'Add'} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="mode-tiles" role="group" aria-label="Type">
          {MODES.map((m) => (
            <button type="button" key={m.value} className="mode-tile" aria-pressed={mode === m.value} onClick={() => changeMode(m.value)}>
              <span className="mode-icon" aria-hidden>
                {m.icon}
              </span>
              <strong>{m.label}</strong>
              <span className="small muted">{m.hint}</span>
            </button>
          ))}
        </div>

        <label className="amount-field">
          <span className="sr-only">Amount</span>
          <span aria-hidden>$</span>
          <MoneyInput value={amount} onChange={setAmount} required className="amount-input" ariaLabel="Amount" />
        </label>

        {mode === 'transfer' ? (
          <div className="form-grid">
            <Field label="From account">
              <AccountSelect value={accountId} onChange={changeAccount} placeholder="Choose…" />
            </Field>
            <Field label="To account">
              <AccountSelect value={toAccountId} onChange={setToAccountId} placeholder="Choose…" />
            </Field>
          </div>
        ) : (
          <>
            <Field label={mode === 'income' ? 'Who received it?' : mode === 'savings' ? 'Whose money?' : 'Who paid?'} group>
              <PayerPicker value={paidBy} onChange={changePayer} people={people} label="Payer" allowJoint />
            </Field>
            <Field label={mode === 'income' ? 'Paid into account' : 'From account'} hint="Keeps account balances up to date">
              <AccountSelect value={accountId} onChange={changeAccount} placeholder="— Not specified —" />
            </Field>
          </>
        )}

        {mode === 'expense' && (
          <Field label="Who is it for?" group>
            <ChoiceGroup
              label="For"
              value={forWhom}
              onChange={setForWhom}
              options={[...people.map((p) => ({ value: p.id, label: p.name })), { value: 'joint', label: '👫 Shared' }]}
            />
            {forWhom === 'joint' && b.splitsOn && <SplitSelect value={split} onChange={setSplit} people={people} />}
          </Field>
        )}

        {mode === 'transfer' ? null : mode === 'savings' ? (
          <Field
            label="Into which goal?"
            group
            hint={(() => {
              const g = goals.find((x) => x.id === bucketId)
              const acc = household.accounts.find((a) => a.id === g?.accountId)
              return acc ? `Money goes into ${acc.name}` : g ? 'Tip: set the account this goal is held in (Goals → Edit)' : undefined
            })()}
          >
            <div className="goal-tiles">
              {goals.map((g) => (
                <button type="button" key={g.id} className="goal-tile" aria-pressed={bucketId === g.id} onClick={() => setBucketId(g.id)}>
                  <span aria-hidden>{bucketIcon(g)}</span>
                  {g.name}
                </button>
              ))}
            </div>
          </Field>
        ) : (
          <Field label={mode === 'income' ? 'What kind of income?' : 'What was it for?'} group>
            <div className="cat-picker">
              {groups.map((g) => (
                <div key={g}>
                  {mode === 'expense' && <div className="cat-group-label">{g}</div>}
                  <div className="choice-group">
                    {categories
                      .filter((c) => c.group === g)
                      .map((c) => (
                        <button
                          type="button"
                          key={c.id}
                          className="choice"
                          aria-pressed={categoryId === c.id}
                          onClick={() => setCategoryId(c.id)}
                        >
                          <span aria-hidden>{categoryIcon(c)}</span> {c.name}
                        </button>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          </Field>
        )}

        {summary && <div className="small muted">{summary}</div>}

        <Field label="Description (optional)">
          <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Woolworths" />
        </Field>

        <div className="form-grid">
          <Field label={repeat === 'none' ? 'Date' : 'First date'}>
            <input className="input" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          {!existing && (
            <Field label="Repeats">
              <select className="input" value={repeat} onChange={(e) => setRepeat(e.target.value as Repeat)}>
                <option value="none">Doesn’t repeat</option>
                {FREQUENCIES.filter((f) => f !== 'once').map((f) => (
                  <option key={f} value={f}>
                    {FREQUENCY_LABELS[f]}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {repeat !== 'none' && (
            <Field label="Ends (optional)">
              <input className="input" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </Field>
          )}
        </div>
        {repeat !== 'none' && (
          <Alert kind="info">
            Creates a {FREQUENCY_LABELS[repeat].toLowerCase()} series. Each occurrence counts automatically on its date – edit, skip or
            stop it any time from Transactions or Plan.
          </Alert>
        )}

        {showMore ? (
          <Field label="Notes">
            <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        ) : (
          <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setShowMore(true)}>
            + Notes
          </button>
        )}

        {(error || b.error) && <Alert>{error ?? b.error}</Alert>}
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            {existing && (
              <button type="button" className="btn btn-danger" onClick={remove} disabled={b.saving}>
                Delete
              </button>
            )}
          </div>
          <div className="row">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={b.saving}>
              {b.saving ? 'Saving…' : repeat === 'none' ? 'Save' : 'Create series'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  )
}

/** Accounts grouped by owner. */
export function AccountSelect({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const { household } = useBudget()
  const accounts = household.accounts.filter((a) => !a.archived || a.id === value)
  const owners: Array<[string, string]> = [...household.people.map((p) => [p.id, p.name] as [string, string]), ['joint', 'Joint']]
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {owners.map(([id, label]) => {
        const list = accounts.filter((a) => (a.ownership.type === 'joint' ? 'joint' : a.ownership.personId) === id)
        return list.length === 0 ? null : (
          <optgroup key={id} label={label}>
            {list.map((a) => (
              <option key={a.id} value={a.id}>
                {accountLabel(a)}
              </option>
            ))}
          </optgroup>
        )
      })}
    </select>
  )
}
