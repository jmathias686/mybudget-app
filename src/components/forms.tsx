import { useState, type FormEvent, type ReactNode } from 'react'
import { fyRange } from '../domain/dates'
import { parseMoney } from '../domain/money'
import { newId } from '../domain/records'
import { defaultPayer } from '../domain/scheduled'
import { JOINT_PAYER, type Allocation, type Category, type IncomeSource, type Ownership, type RecurringItem, type Schedule, type TransferSeries } from '../domain/schema'
import { useBudget } from '../state/budget'
import { AccountSelect } from './EntryForm'
import { MoneyInput, OwnershipPicker, PayerPicker, ScheduleFields } from './inputs'
import { Alert, Field, Modal } from './ui'

const centsToInput = (c?: number) => (c === undefined ? '' : (c / 100).toFixed(2))

export function CategorySelect({
  value,
  onChange,
  categories,
}: {
  value: string
  onChange: (v: string) => void
  categories: Category[]
}) {
  const groups = [...new Set(categories.map((c) => c.group))]
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)} required>
      <option value="">Choose…</option>
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {categories
            .filter((c) => c.group === g)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  )
}


function FormModal({
  title,
  onClose,
  onSubmit,
  onDelete,
  error,
  children,
}: {
  title: string
  onClose: () => void
  onSubmit: () => void
  onDelete?: () => void
  error: string | null
  children: ReactNode
}) {
  const { saving, error: saveError } = useBudget()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSubmit()
  }
  return (
    <Modal title={title} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {children}
        {(error || saveError) && <Alert>{error ?? saveError}</Alert>}
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            {onDelete && (
              <button type="button" className="btn btn-danger" onClick={onDelete} disabled={saving}>
                Delete
              </button>
            )}
          </div>
          <div className="row">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  )
}

const JOINT_DEFAULT: Ownership = { type: 'joint', split: { method: 'household-default' } }

function defaultSchedule(frequency: Schedule['frequency'], startDate: string): Schedule {
  return { frequency, startDate }
}

export function RecurringForm({ existing, onClose }: { existing?: RecurringItem; onClose: () => void }) {
  const b = useBudget()
  const { household } = b
  const [name, setName] = useState(existing?.name ?? '')
  const [categoryId, setCategoryId] = useState(existing?.categoryId ?? '')
  const [amount, setAmount] = useState(centsToInput(existing?.amount))
  const [schedule, setSchedule] = useState<Schedule>(existing?.schedule ?? defaultSchedule('monthly', b.today))
  const [ownership, setOwnership] = useState<Ownership>(existing?.ownership ?? JOINT_DEFAULT)
  const [paidBy, setPaidBy] = useState(() => (existing ? defaultPayer('recurring', existing) : JOINT_PAYER))
  const [accountId, setAccountId] = useState(existing?.accountId ?? '')
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [estimate, setEstimate] = useState(existing?.estimate ?? false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const cents = parseMoney(amount)
    if (cents === null || cents < 0) return setError('Enter a valid amount')
    if (!name.trim() || !categoryId) return setError('Name and category are required')
    const ok = await b.savePlanItem('recurring', {
      ...existing,
      id: existing?.id ?? newId(),
      name: name.trim(),
      categoryId,
      amount: cents,
      schedule,
      ownership,
      paidBy,
      accountId: accountId || undefined,
      notes: notes.trim() || undefined,
      estimate: estimate || undefined,
    })
    if (ok) onClose()
  }
  const remove = async () => {
    if (existing && confirm(`Delete "${existing.name}" from the plan?`) && (await b.deletePlanItem('recurring', existing.id))) onClose()
  }

  return (
    <FormModal
      title={existing ? 'Edit recurring expense' : 'Add recurring expense'}
      onClose={onClose}
      onSubmit={submit}
      onDelete={existing ? remove : undefined}
      error={error}
    >
      <div className="form-grid">
        <Field label="Name">
          <input className="input" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rent" />
        </Field>
        <Field label="Category">
          <CategorySelect
            value={categoryId}
            onChange={setCategoryId}
            categories={household.categories.filter((c) => c.kind === 'expense' && !c.archived)}
          />
        </Field>
        <Field label="Amount per occurrence">
          <MoneyInput value={amount} onChange={setAmount} required />
        </Field>
        <Field label="Paid from account">
          <AccountSelect value={accountId} onChange={setAccountId} placeholder="—" />
        </Field>
      </div>
      <ScheduleFields value={schedule} onChange={setSchedule} />
      <Field label="Whose cost" group>
        <OwnershipPicker value={ownership} onChange={setOwnership} people={household.people} jointLabel="👫 Shared" />
      </Field>
      <Field label="Usually paid by" group hint="Joint account = no one owes anyone; a person = the other owes their share">
        <PayerPicker value={paidBy} onChange={setPaidBy} people={household.people} />
      </Field>
      <Field label="Notes">
        <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. 15th of each month" />
      </Field>
      <label className="row small">
        <input type="checkbox" checked={estimate} onChange={(e) => setEstimate(e.target.checked)} /> Amount varies (estimate) – ask us to
        confirm the actual amount each time
      </label>
    </FormModal>
  )
}

export function IncomeForm({ existing, onClose }: { existing?: IncomeSource; onClose: () => void }) {
  const b = useBudget()
  const { household, me } = b
  const [personId, setPersonId] = useState(existing?.personId ?? me?.id ?? household.people[0]?.id ?? '')
  const [name, setName] = useState(existing?.name ?? 'Salary')
  const [amount, setAmount] = useState(centsToInput(existing?.netAmount))
  const [schedule, setSchedule] = useState<Schedule>(existing?.schedule ?? defaultSchedule('fortnightly', b.today))
  const [accountId, setAccountId] = useState(existing?.accountId ?? '')
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [estimate, setEstimate] = useState(existing?.estimate ?? false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const cents = parseMoney(amount)
    if (cents === null || cents < 0) return setError('Enter a valid amount')
    const ok = await b.savePlanItem('incomes', {
      ...existing,
      id: existing?.id ?? newId(),
      personId,
      name: name.trim() || 'Income',
      netAmount: cents,
      schedule,
      accountId: accountId || undefined,
      categoryId: existing?.categoryId ?? household.categories.find((c) => c.kind === 'income')?.id,
      notes: notes.trim() || undefined,
      estimate: estimate || undefined,
    })
    if (ok) onClose()
  }
  const remove = async () => {
    if (existing && confirm(`Delete income "${existing.name}"?`) && (await b.deletePlanItem('incomes', existing.id))) onClose()
  }

  return (
    <FormModal
      title={existing ? 'Edit income' : 'Add income / pay cycle'}
      onClose={onClose}
      onSubmit={submit}
      onDelete={existing ? remove : undefined}
      error={error}
    >
      <div className="form-grid">
        <Field label="Person">
          <select className="input" value={personId} onChange={(e) => setPersonId(e.target.value)}>
            {household.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Name">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Net pay per pay day" hint="After tax, HECS and Medicare">
          <MoneyInput value={amount} onChange={setAmount} required />
        </Field>
        <Field label="Paid into">
          <AccountSelect value={accountId} onChange={setAccountId} placeholder="—" />
        </Field>
      </div>
      <ScheduleFields value={schedule} onChange={setSchedule} />
      <Field label="Notes">
        <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <label className="row small">
        <input type="checkbox" checked={estimate} onChange={(e) => setEstimate(e.target.checked)} /> Amount varies (estimate) – ask us to
        confirm the actual amount each time
      </label>
    </FormModal>
  )
}

export function AllocationForm({
  existing,
  defaultBucketId,
  defaultStart,
  onClose,
}: {
  existing?: Allocation
  /** New allocation: pre-select this goal / spending pot (its owner becomes the default owner and payer). */
  defaultBucketId?: string
  defaultStart?: string
  onClose: () => void
}) {
  const b = useBudget()
  const { household } = b
  const fyStart = fyRange(b.fy, household.settings.fyStartMonth).start
  const preset = household.buckets.find((x) => x.id === defaultBucketId)
  const [bucketId, setBucketId] = useState(existing?.bucketId ?? defaultBucketId ?? '')
  const [amount, setAmount] = useState(centsToInput(existing?.amount))
  const [schedule, setSchedule] = useState<Schedule>(existing?.schedule ?? defaultSchedule('monthly', defaultStart ?? fyStart))
  const [ownership, setOwnership] = useState<Ownership>(existing?.ownership ?? preset?.ownership ?? JOINT_DEFAULT)
  const [paidBy, setPaidBy] = useState(() =>
    existing ? defaultPayer('allocations', existing) : preset?.ownership.type === 'personal' ? preset.ownership.personId : JOINT_PAYER,
  )
  const [accountId, setAccountId] = useState(existing?.accountId ?? '')
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const cents = parseMoney(amount)
    if (cents === null || cents < 0) return setError('Enter a valid amount')
    if (!bucketId) return setError('Choose a goal or spending money')
    const ok = await b.savePlanItem('allocations', {
      ...existing,
      id: existing?.id ?? newId(),
      bucketId,
      amount: cents,
      schedule,
      ownership,
      paidBy,
      accountId: accountId || undefined,
    })
    if (ok) onClose()
  }
  const remove = async () => {
    if (existing && confirm('Delete this allocation?') && (await b.deletePlanItem('allocations', existing.id))) onClose()
  }

  return (
    <FormModal
      title={existing ? 'Edit regular transfer' : 'Add savings or spending money'}
      onClose={onClose}
      onSubmit={submit}
      onDelete={existing ? remove : undefined}
      error={error}
    >
      <div className="form-grid">
        <Field label="Goal or spending money">
          <select className="input" value={bucketId} onChange={(e) => setBucketId(e.target.value)} required>
            <option value="">Choose…</option>
            {household.buckets
              .filter((x) => !x.archived)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Amount per occurrence">
          <MoneyInput value={amount} onChange={setAmount} required />
        </Field>
      </div>
      <ScheduleFields value={schedule} onChange={setSchedule} />
      <Field label="Whose money" group>
        <PayerPicker value={paidBy} onChange={setPaidBy} people={household.people} />
      </Field>
      <Field label="From account" hint="The goal’s own account is where it goes">
        <AccountSelect value={accountId} onChange={setAccountId} placeholder="— Not specified —" />
      </Field>
      <Field label="Counts as whose savings" group>
        <OwnershipPicker value={ownership} onChange={setOwnership} people={household.people} jointLabel="👫 Shared" />
      </Field>
    </FormModal>
  )
}

export function TransferForm({ existing, onClose }: { existing?: TransferSeries; onClose: () => void }) {
  const b = useBudget()
  const [name, setName] = useState(existing?.name ?? '')
  const [amount, setAmount] = useState(centsToInput(existing?.amount))
  const [schedule, setSchedule] = useState<Schedule>(existing?.schedule ?? defaultSchedule('monthly', b.today))
  const [fromAccountId, setFrom] = useState(existing?.fromAccountId ?? '')
  const [toAccountId, setTo] = useState(existing?.toAccountId ?? '')
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [estimate, setEstimate] = useState(existing?.estimate ?? false)
  const [error, setError] = useState<string | null>(null)
  const accName = (id: string) => b.household.accounts.find((a) => a.id === id)?.name ?? ''

  const submit = async () => {
    const cents = parseMoney(amount)
    if (cents === null || cents <= 0) return setError('Enter an amount greater than zero')
    if (!fromAccountId || !toAccountId) return setError('Choose both accounts')
    if (fromAccountId === toAccountId) return setError('Choose two different accounts')
    const ok = await b.savePlanItem('transfers', {
      ...existing,
      id: existing?.id ?? newId(),
      name: name.trim() || `${accName(fromAccountId)} → ${accName(toAccountId)}`,
      amount: cents,
      schedule,
      fromAccountId,
      toAccountId,
      paidBy: existing?.paidBy ?? JOINT_PAYER,
      notes: notes.trim() || undefined,
      estimate: estimate || undefined,
    })
    if (ok) onClose()
  }
  const remove = async () => {
    if (existing && confirm(`Delete the "${existing.name}" transfer series?`) && (await b.deletePlanItem('transfers', existing.id))) onClose()
  }

  return (
    <FormModal
      title={existing ? 'Edit scheduled transfer' : 'New scheduled transfer'}
      onClose={onClose}
      onSubmit={submit}
      onDelete={existing ? remove : undefined}
      error={error}
    >
      <div className="form-grid">
        <Field label="From account">
          <AccountSelect value={fromAccountId} onChange={setFrom} placeholder="Choose…" />
        </Field>
        <Field label="To account">
          <AccountSelect value={toAccountId} onChange={setTo} placeholder="Choose…" />
        </Field>
        <Field label="Amount each time">
          <MoneyInput value={amount} onChange={setAmount} required />
        </Field>
        <Field label="Name (optional)">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Pay day sweep to offset" />
        </Field>
      </div>
      <ScheduleFields value={schedule} onChange={setSchedule} />
      <Field label="Notes">
        <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <label className="row small">
        <input type="checkbox" checked={estimate} onChange={(e) => setEstimate(e.target.checked)} /> Amount varies (estimate) – ask us to
        confirm the actual amount each time
      </label>
    </FormModal>
  )
}

export function SettlementForm({
  initial,
  onClose,
}: {
  initial: { from: string; to: string; amount: number }
  onClose: () => void
}) {
  const b = useBudget()
  const people = b.household.people
  const [from, setFrom] = useState(initial.from)
  const [to, setTo] = useState(initial.to)
  const [amount, setAmount] = useState(centsToInput(initial.amount))
  const [date, setDate] = useState(b.today)
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const cents = parseMoney(amount)
    if (!cents || cents <= 0) return setError('Enter an amount greater than zero')
    if (from === to) return setError('Choose two different people')
    if (await b.saveSettlement({ id: newId(), from, to, amount: cents, date, note: note.trim() || undefined })) onClose()
  }

  const personSelect = (value: string, onChange: (v: string) => void) => (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  )

  return (
    <FormModal title="Settle up" onClose={onClose} onSubmit={submit} error={error}>
      <div className="form-grid">
        <Field label="From">{personSelect(from, setFrom)}</Field>
        <Field label="To">{personSelect(to, setTo)}</Field>
        <Field label="Amount">
          <MoneyInput value={amount} onChange={setAmount} required />
        </Field>
        <Field label="Date">
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </Field>
      </div>
      <Field label="Note">
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Bank transfer" />
      </Field>
    </FormModal>
  )
}
