import { mergeImpact } from '../domain/bulk'
import { useState } from 'react'
import { GROUP_COLOURS } from '../domain/defaults'
import { newId, upsertById } from '../domain/records'
import type { Category } from '../domain/schema'
import { useBudget } from '../state/budget'
import { categoryIcon } from './icons'
import { ChoiceGroup } from './inputs'
import { Alert, Card, Field, Modal } from './ui'

const OLD_CAR = ['cat-fuel', 'cat-car-maintenance', 'cat-car-insurance', 'cat-ctp', 'cat-car-rego']
const SUGGESTED: Category[] = [
  { id: 'cat-car', name: 'Car', group: 'Travel', kind: 'expense', colour: '#0ea5e9', icon: '🚗', archived: false },
  { id: 'cat-medical', name: 'Medical', group: 'Health', kind: 'expense', colour: '#ec4899', icon: '💊', archived: false },
  { id: 'cat-mortgage', name: 'Mortgage repayments', group: 'Housing', kind: 'expense', colour: '#6366f1', icon: '🏦', archived: false },
]

function CategoryForm({ existing, onClose }: { existing?: Category; onClose: () => void }) {
  const b = useBudget()
  const { household } = b
  const groups = [...new Set(household.categories.map((c) => c.group))]
  const [name, setName] = useState(existing?.name ?? '')
  const [kind, setKind] = useState<Category['kind']>(existing?.kind ?? 'expense')
  const [group, setGroup] = useState(existing?.group ?? 'Other')
  const [newGroup, setNewGroup] = useState('')
  const [icon, setIcon] = useState(existing?.icon ?? '')
  const [archived, setArchived] = useState(existing?.archived ?? false)
  const [mergeInto, setMergeInto] = useState('')
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    if (!name.trim()) return setError('Give the category a name')
    const g = group === '__new' ? newGroup.trim() : group
    if (!g) return setError('Name the new group')
    const cat: Category = {
      id: existing?.id ?? `cat-${newId()}`,
      name: name.trim(),
      kind,
      group: kind === 'income' ? 'Income' : g,
      colour: existing?.colour ?? GROUP_COLOURS[g] ?? '#64748b',
      icon: icon.trim() || undefined,
      archived,
    }
    if (await b.updateHousehold((h) => ({ ...h, categories: upsertById(h.categories, cat) }))) onClose()
  }
  const [confirmMerge, setConfirmMerge] = useState(false)
  const target = household.categories.find((c) => c.id === mergeInto)
  const impact = existing ? mergeImpact([existing.id], b.ledgers, b.plans, household.loans) : null
  const merge = async () => {
    if (!existing || !target) return
    if (await b.mergeCategories([existing.id], target.id)) onClose()
  }

  return (
    <Modal
      title={existing ? `Edit ${existing.name}` : 'New category'}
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
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Medical" />
        </Field>
        <Field label="Icon (emoji, optional)">
          <input className="input" value={icon} onChange={(e) => setIcon(e.target.value)} placeholder="💊" maxLength={4} />
        </Field>
      </div>
      {!existing && (
        <Field label="Type" group>
          <ChoiceGroup
            label="Type"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'expense', label: 'Expense' },
              { value: 'income', label: 'Income' },
            ]}
          />
        </Field>
      )}
      {kind === 'expense' && (
        <div className="form-grid">
          <Field label="Group">
            <select className="input" value={group} onChange={(e) => setGroup(e.target.value)}>
              {groups
                .filter((g) => g !== 'Income')
                .map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              <option value="__new">+ New group…</option>
            </select>
          </Field>
          {group === '__new' && (
            <Field label="New group name">
              <input className="input" value={newGroup} onChange={(e) => setNewGroup(e.target.value)} />
            </Field>
          )}
        </div>
      )}
      {existing && (
        <>
          <label className="row small">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Archived (hidden when adding entries;
            history keeps it)
          </label>
          <Field label="Merge into another category" hint="Moves all past transactions and regular items, then archives this one">
            <div className="row">
              <select className="input" style={{ flex: 1 }} value={mergeInto} onChange={(e) => setMergeInto(e.target.value)}>
                <option value="">Choose…</option>
                {household.categories
                  .filter((c) => c.id !== existing.id && c.kind === existing.kind && !c.archived)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.group} › {c.name}
                    </option>
                  ))}
              </select>
              <button type="button" className="btn btn-danger" disabled={!mergeInto || b.saving} onClick={() => setConfirmMerge(true)}>
                Merge
              </button>
            </div>
          </Field>
        </>
      )}
      {(error || b.error) && <Alert>{error ?? b.error}</Alert>}
    {confirmMerge && existing && target && impact && (
        <Modal
          title={`Merge “${existing.name}” into “${target.name}”?`}
          onClose={() => setConfirmMerge(false)}
          footer={
            <>
              <button className="btn" onClick={() => setConfirmMerge(false)}>
                Cancel
              </button>
              <button className="btn btn-danger" disabled={b.saving} onClick={merge}>
                Merge
              </button>
            </>
          }
        >
          <ul className="fix-preview">
            <li>{impact.entries} one-off entr{impact.entries === 1 ? 'y' : 'ies'} move to “{target.name}”</li>
            <li>{impact.series} regular item{impact.series === 1 ? '' : 's'} move to “{target.name}”</li>
            {impact.loans > 0 && <li>{impact.loans} loan{impact.loans === 1 ? '' : 's'} use “{target.name}” for repayments</li>}
            <li>“{existing.name}” is archived (you can bring it back later)</li>
          </ul>
          <span className="small muted">Saved together – either everything moves or nothing does.</span>
        </Modal>
      )}
      </Modal>
  )
}

export function CategoriesManager() {
  const b = useBudget()
  const { household } = b
  const [editing, setEditing] = useState<Category | 'new' | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const cats = household.categories.filter((c) => showArchived || !c.archived)
  const groups = [...new Set(cats.map((c) => c.group))]
  const oldCar = household.categories.filter((c) => OLD_CAR.includes(c.id) && !c.archived)
  const missing = SUGGESTED.filter((s) => !household.categories.some((c) => c.id === s.id || c.name.toLowerCase() === s.name.toLowerCase()))

  const addMissing = (only?: string) =>
    b.updateHousehold((h) => ({
      ...h,
      categories: [...h.categories, ...missing.filter((m) => (!only || m.id === only) && !h.categories.some((c) => c.id === m.id))],
    }))
  const tidyCar = async () => {
    if (!household.categories.some((c) => c.id === 'cat-car')) if (!(await addMissing('cat-car'))) return
    await b.mergeCategories(oldCar.map((c) => c.id), 'cat-car')
  }

  return (
    <Card
      title="Categories"
      actions={
        <button className="btn btn-sm btn-primary" onClick={() => setEditing('new')}>
          + Add category
        </button>
      }
    >
      {(oldCar.length > 0 || missing.length > 0) && (
        <Alert kind="info">
          <div className="stack" style={{ gap: 8 }}>
            {oldCar.length > 0 && (
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span>Merge {oldCar.map((c) => c.name).join(', ')} into a single “Car” category?</span>
                <button className="btn btn-sm" disabled={b.saving} onClick={tidyCar}>
                  Merge into Car
                </button>
              </div>
            )}
            {missing.length > 0 && (
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span>Add suggested categories: {missing.map((m) => m.name).join(', ')}</span>
                <button className="btn btn-sm" disabled={b.saving} onClick={() => addMissing()}>
                  Add
                </button>
              </div>
            )}
          </div>
        </Alert>
      )}
      {groups.map((g) => (
        <div key={g}>
          <div className="tx-day">{g}</div>
          <div className="choice-group">
            {cats
              .filter((c) => c.group === g)
              .map((c) => (
                <button key={c.id} className="choice" onClick={() => setEditing(c)} style={c.archived ? { opacity: 0.5 } : undefined}>
                  <span aria-hidden>{categoryIcon(c)}</span> {c.name}
                </button>
              ))}
          </div>
        </div>
      ))}
      <label className="row small" style={{ marginTop: 10 }}>
        <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
      </label>
      {editing && <CategoryForm existing={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </Card>
  )
}
