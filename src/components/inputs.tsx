import { useState } from 'react'
import { FREQUENCY_LABELS } from '../domain/recurrence'
import { FREQUENCIES, type Frequency, type Ownership, type Person, type Schedule, type SplitRule } from '../domain/schema'
import { Field, Segmented } from './ui'

/** Money input that keeps the raw text while typing. */
export function MoneyInput({
  value,
  onChange,
  id,
  required,
}: {
  value: string
  onChange: (v: string) => void
  id?: string
  required?: boolean
}) {
  return (
    <input
      id={id}
      className="input num"
      inputMode="decimal"
      placeholder="0.00"
      value={value}
      required={required}
      onChange={(e) => onChange(e.target.value)}
      style={{ textAlign: 'left' }}
    />
  )
}

type SplitChoice = SplitRule['method']

export function OwnershipPicker({
  value,
  onChange,
  people,
}: {
  value: Ownership
  onChange: (o: Ownership) => void
  people: Person[]
}) {
  const current = value.type === 'joint' ? 'joint' : value.personId
  const [weights, setWeights] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      people.map((p) => [
        p.id,
        value.type === 'joint' && value.split.method === 'weights'
          ? String(value.split.weights[p.id] ?? 0)
          : String(Math.round(100 / Math.max(people.length, 1))),
      ]),
    ),
  )

  const setWeightsRule = (next: Record<string, string>) => {
    setWeights(next)
    onChange({
      type: 'joint',
      split: { method: 'weights', weights: Object.fromEntries(Object.entries(next).map(([k, v]) => [k, Math.max(0, Number(v) || 0)])) },
    })
  }

  return (
    <div className="stack" style={{ gap: 8 }}>
      <Segmented
        label="Whose cost"
        value={current}
        onChange={(v) =>
          onChange(v === 'joint' ? { type: 'joint', split: { method: 'household-default' } } : { type: 'personal', personId: v })
        }
        options={[...people.map((p) => ({ value: p.id, label: p.name })), { value: 'joint', label: 'Joint' }]}
      />
      {value.type === 'joint' && (
        <div className="row">
          <select
            className="input"
            style={{ width: 'auto' }}
            aria-label="Split"
            value={value.split.method}
            onChange={(e) => {
              const method = e.target.value as SplitChoice
              if (method === 'weights') setWeightsRule(weights)
              else if (method !== 'fixed') onChange({ type: 'joint', split: { method } })
            }}
          >
            <option value="household-default">Household default split</option>
            <option value="equal">Equal</option>
            <option value="income-ratio">By income ratio</option>
            <option value="weights">Custom %</option>
          </select>
          {value.split.method === 'weights' &&
            people.map((p) => (
              <label key={p.id} className="row small">
                {p.name}
                <input
                  className="input num"
                  style={{ width: 70 }}
                  inputMode="decimal"
                  value={weights[p.id] ?? ''}
                  onChange={(e) => setWeightsRule({ ...weights, [p.id]: e.target.value })}
                />
                %
              </label>
            ))}
        </div>
      )}
    </div>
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
