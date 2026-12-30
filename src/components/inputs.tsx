import { useState, type ReactNode } from 'react'
import { FREQUENCY_LABELS } from '../domain/recurrence'
import { FREQUENCIES, JOINT_PAYER, type Frequency, type Ownership, type Person, type Schedule, type SplitRule } from '../domain/schema'
import { useBudget } from '../state/budget'
import { Field } from './ui'

/** Money input that keeps the raw text while typing. */
export function MoneyInput({
  value,
  onChange,
  id,
  required,
  className = '',
  ariaLabel,
}: {
  value: string
  onChange: (v: string) => void
  id?: string
  required?: boolean
  className?: string
  ariaLabel?: string
}) {
  return (
    <input
      id={id}
      className={`input num ${className}`}
      inputMode="decimal"
      placeholder="0.00"
      aria-label={ariaLabel}
      value={value}
      required={required}
      onChange={(e) => onChange(e.target.value)}
      style={{ textAlign: 'left' }}
    />
  )
}

export interface Choice<T extends string> {
  value: T
  label: ReactNode
}

/** Large, wrapping, touch-friendly single-choice buttons. */
export function ChoiceGroup<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T | null
  options: Array<Choice<T>>
  onChange: (v: T) => void
}) {
  return (
    <div className="choice-group" role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" key={o.value} className="choice" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** How a joint amount is split between people. */
export function SplitSelect({ value, onChange, people }: { value: SplitRule; onChange: (s: SplitRule) => void; people: Person[] }) {
  const [weights, setWeights] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      people.map((p) => [
        p.id,
        value.method === 'weights' ? String(value.weights[p.id] ?? 0) : String(Math.round(100 / Math.max(people.length, 1))),
      ]),
    ),
  )
  const emitWeights = (next: Record<string, string>) => {
    setWeights(next)
    onChange({ method: 'weights', weights: Object.fromEntries(Object.entries(next).map(([k, v]) => [k, Math.max(0, Number(v) || 0)])) })
  }
  return (
    <div className="row">
      <select
        className="input"
        style={{ width: 'auto' }}
        aria-label="Split"
        value={value.method === 'fixed' ? 'weights' : value.method}
        onChange={(e) => {
          const method = e.target.value as SplitRule['method']
          if (method === 'weights') emitWeights(weights)
          else if (method !== 'fixed') onChange({ method })
        }}
      >
        <option value="household-default">Household default split</option>
        <option value="equal">Equal</option>
        <option value="income-ratio">By income ratio</option>
        <option value="weights">Custom %</option>
      </select>
      {value.method === 'weights' &&
        people.map((p) => (
          <label key={p.id} className="row small">
            {p.name}
            <input
              className="input num"
              style={{ width: 70 }}
              inputMode="decimal"
              value={weights[p.id] ?? ''}
              onChange={(e) => emitWeights({ ...weights, [p.id]: e.target.value })}
            />
            %
          </label>
        ))}
    </div>
  )
}

export function OwnershipPicker({
  value,
  onChange,
  people,
  jointLabel = 'Joint',
}: {
  value: Ownership
  onChange: (o: Ownership) => void
  people: Person[]
  jointLabel?: string
}) {
  const splitsOn = useBudget().splitsOn
  return (
    <div className="stack" style={{ gap: 8 }}>
      <ChoiceGroup
        label="Whose"
        value={value.type === 'joint' ? 'joint' : value.personId}
        onChange={(v) =>
          onChange(v === 'joint' ? { type: 'joint', split: { method: 'household-default' } } : { type: 'personal', personId: v })
        }
        options={[...people.map((p) => ({ value: p.id, label: p.name })), { value: 'joint', label: jointLabel }]}
      />
      {value.type === 'joint' && splitsOn && (
        <SplitSelect value={value.split} onChange={(split) => onChange({ type: 'joint', split })} people={people} />
      )}
    </div>
  )
}

/** Who pays: a person or joint money. */
export function PayerPicker({
  value,
  onChange,
  people,
  label = 'Paid by',
  allowJoint = true,
}: {
  value: string
  onChange: (v: string) => void
  people: Person[]
  label?: string
  allowJoint?: boolean
}) {
  return (
    <ChoiceGroup
      label={label}
      value={value}
      onChange={onChange}
      options={[
        ...people.map((p) => ({ value: p.id, label: p.name })),
        ...(allowJoint ? [{ value: JOINT_PAYER, label: '🤝 Joint account' }] : []),
      ]}
    />
  )
}

export function ScheduleFields({ value, onChange }: { value: Schedule; onChange: (s: Schedule) => void }) {
  return (
    <div className="form-grid">
      <Field label="Frequency">
        <select
          className="input"
          value={value.frequency}
          onChange={(e) => onChange({ ...value, frequency: e.target.value as Frequency })}
        >
          {FREQUENCIES.map((f) => (
            <option key={f} value={f}>
              {FREQUENCY_LABELS[f]}
            </option>
          ))}
        </select>
      </Field>
      <Field label={value.frequency === 'once' ? 'Date' : 'First date'} hint="Anchors the cycle (e.g. first pay day)">
        <input
          className="input"
          type="date"
          required
          value={value.startDate}
          onChange={(e) => onChange({ ...value, startDate: e.target.value })}
        />
      </Field>
      {value.frequency !== 'once' && (
        <Field label="End date (optional)">
          <input
            className="input"
            type="date"
            value={value.endDate ?? ''}
            onChange={(e) => onChange({ ...value, endDate: e.target.value || undefined })}
          />
        </Field>
      )}
    </div>
  )
}
