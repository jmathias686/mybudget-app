import { useState, type FormEvent, type ReactNode } from 'react'
import { fyRange } from '../domain/dates'
import { formatMoney, parseMoney } from '../domain/money'
import { newId } from '../domain/records'
import type {
  Allocation,
  Category,
  IncomeSource,
  Ownership,
  RecurringItem,
  Schedule,
  Transaction,
  TransactionType,
} from '../domain/schema'
import { useBudget } from '../state/budget'
import { MoneyInput, OwnershipPicker, ScheduleFields } from './inputs'
import { Alert, Field, Modal, Segmented } from './ui'

const centsToInput = (c?: number) => (c === undefined ? '' : (c / 100).toFixed(2))

function CategorySelect({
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

function AccountSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { household } = useBudget()
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">—</option>
      {household.accounts
        .filter((a) => !a.archived)
        .map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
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

export function TransactionForm({ existing, onClose }: { existing?: Transaction; onClose: () => void }) {
  const b = useBudget()
  const { household, plan, me } = b
  const people = household.people
  const [type, setType] = useState<TransactionType>(existing?.type ?? 'expense')
  const [amount, setAmount] = useState(centsToInput(existing?.amount))
  const [date, setDate] = useState(existing?.date ?? b.today)
  const [description, setDescription] = useState(existing?.description ?? '')
  const [categoryId, setCategoryId] = useState(existing?.categoryId ?? '')
  const [bucketId, setBucketId] = useState(existing?.bucketId ?? '')
  const [accountId, setAccountId] = useState(existing?.accountId ?? '')
  const [paidBy, setPaidBy] = useState(existing?.paidBy ?? me?.id ?? people[0]?.id ?? '')
  const [ownership, setOwnership] = useState<Ownership>(existing?.ownership ?? JOINT_DEFAULT)
  const [recurringId, setRecurringId] = useState(existing?.recurringId ?? '')
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [error, setError] = useState<string | null>(null)

  const categories = household.categories.filter((c) => !c.archived && c.kind === (type === 'income' ? 'income' : 'expense'))
  const planned = plan.recurring.filter((r) => !categoryId || r.categoryId === categoryId)

  const changeType = (t: TransactionType) => {
    setType(t)
    setCategoryId('')
    if (!existing) setOwnership(t === 'income' ? { type: 'personal', personId: paidBy } : JOINT_DEFAULT)
  }

  const linkPlanned = (id: string) => {
    setRecurringId(id)
    const item = plan.recurring.find((r) => r.id === id)
    if (!item) return
    setCategoryId(item.categoryId)
    setOwnership(item.ownership)
    if (!amount) setAmount(centsToInput(item.amount))
    if (!description) setDescription(item.name)
    if (!accountId && item.accountId) setAccountId(item.accountId)
  }

  const submit = async () => {
    const cents = parseMoney(amount)
    if (!cents || cents <= 0) return setError('Enter an amount greater than zero')
    if (type !== 'savings' && !categoryId) return setError('Choose a category')
    if (type === 'savings' && !bucketId) return setError('Choose a savings bucket')
    const fallback =
      type === 'savings'
        ? household.buckets.find((x) => x.id === bucketId)?.name
        : household.categories.find((c) => c.id === categoryId)?.name
    const ok = await b.saveTransaction(
      {
        ...existing,
        id: existing?.id ?? newId(),
        date,
        type,
        amount: cents,
        description: description.trim() || fallback || '',
        categoryId: type === 'savings' ? undefined : categoryId,
        bucketId: type === 'savings' ? bucketId : undefined,
        accountId: accountId || undefined,
        paidBy,
        ownership,
        recurringId: type === 'expense' && recurringId ? recurringId : undefined,
        notes: notes.trim() || undefined,
      },
      existing,
    )
    if (ok) onClose()
  }

  const remove = async () => {
    if (existing && confirm('Delete this transaction?') && (await b.deleteTransaction(existing))) onClose()
  }

  return (
    <FormModal
      title={existing ? 'Edit transaction' : 'Add transaction'}
      onClose={onClose}
      onSubmit={submit}
      onDelete={existing ? remove : undefined}
      error={error}
    >
      <Segmented
        label="Type"
        value={type}
        onChange={changeType}
        options={[
          { value: 'expense', label: 'Expense' },
          { value: 'income', label: 'Income' },
          { value: 'savings', label: 'Savings' },
        ]}
      />
      <div className="form-grid">
        <Field label="Amount">
          <MoneyInput value={amount} onChange={setAmount} required />
        </Field>
        <Field label="Date">
          <input className="input" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      <Field label="Description">
        <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Woolworths" />
      </Field>
      <div className="form-grid">
        {type === 'savings' ? (
          <Field label="Bucket">
            <select className="input" value={bucketId} onChange={(e) => setBucketId(e.target.value)} required>
              <option value="">Choose…</option>
              {household.buckets
                .filter((x) => !x.archived && x.kind !== 'spending')
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
          </Field>
        ) : (
          <Field label="Category">
            <CategorySelect value={categoryId} onChange={setCategoryId} categories={categories} />
          </Field>
        )}
        <Field label="Account">
          <AccountSelect value={accountId} onChange={setAccountId} />
        </Field>
        <Field label={type === 'income' ? 'Received by' : 'Paid by'}>
          <select className="input" value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label={type === 'income' ? 'Whose income' : 'Whose cost'} group>
        <OwnershipPicker value={ownership} onChange={setOwnership} people={people} />
      </Field>
      {type === 'expense' && planned.length > 0 && (
        <Field label="Planned item (optional)" hint="Links this actual to a recurring bill for projected vs actual">
          <select className="input" value={recurringId} onChange={(e) => linkPlanned(e.target.value)}>
            <option value="">—</option>
            {planned.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({formatMoney(r.amount)})
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Notes">
        <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </FormModal>
  )
}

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
  const [accountId, setAccountId] = useState(existing?.accountId ?? '')
  const [notes, setNotes] = useState(existing?.notes ?? '')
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
      accountId: accountId || undefined,
      notes: notes.trim() || undefined,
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
          <AccountSelect value={accountId} onChange={setAccountId} />
        </Field>
      </div>
      <ScheduleFields value={schedule} onChange={setSchedule} />
      <Field label="Whose cost" group>
        <OwnershipPicker value={ownership} onChange={setOwnership} people={household.people} />
      </Field>
      <Field label="Notes">
        <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. 15th of each month" />
      </Field>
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
          <AccountSelect value={accountId} onChange={setAccountId} />
        </Field>
      </div>
      <ScheduleFields value={schedule} onChange={setSchedule} />
      <Field label="Notes">
        <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </FormModal>
  )
}

export function AllocationForm({ existing, onClose }: { existing?: Allocation; onClose: () => void }) {
  const b = useBudget()
  const { household } = b
  const fyStart = fyRange(b.fy, household.settings.fyStartMonth).start
  const [bucketId, setBucketId] = useState(existing?.bucketId ?? '')
  const [amount, setAmount] = useState(centsToInput(existing?.amount))
  const [schedule, setSchedule] = useState<Schedule>(existing?.schedule ?? defaultSchedule('monthly', fyStart))
  const [ownership, setOwnership] = useState<Ownership>(existing?.ownership ?? JOINT_DEFAULT)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const cents = parseMoney(amount)
    if (cents === null || cents < 0) return setError('Enter a valid amount')
    if (!bucketId) return setError('Choose a bucket')
    const ok = await b.savePlanItem('allocations', {
      ...existing,
      id: existing?.id ?? newId(),
      bucketId,
      amount: cents,
      schedule,
      ownership,
    })
    if (ok) onClose()
  }
  const remove = async () => {
    if (existing && confirm('Delete this allocation?') && (await b.deletePlanItem('allocations', existing.id))) onClose()
  }

  return (
    <FormModal
      title={existing ? 'Edit allocation' : 'Add savings / spending allocation'}
      onClose={onClose}
      onSubmit={submit}
      onDelete={existing ? remove : undefined}
      error={error}
    >
      <div className="form-grid">
        <Field label="Bucket">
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
      <Field label="Funded by" group>
        <OwnershipPicker value={ownership} onChange={setOwnership} people={household.people} />
      </Field>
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
