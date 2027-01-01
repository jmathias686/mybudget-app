import { useState } from 'react'
import { applyBulkPatch, countChanged, type BulkPatch } from '../domain/bulk'
import { JOINT_PAYER, type Ownership, type Transaction } from '../domain/schema'
import { useBudget } from '../state/budget'
import { AccountSelect } from './EntryForm'
import { CategorySelect } from './forms'
import { OwnershipPicker, PayerPicker } from './inputs'
import { Alert, Modal } from './ui'

type Field = 'category' | 'account' | 'owner' | 'payer'

/** Bar shown while selecting entries: choose what to change (with a preview of how many change), or delete. */
export function BulkBar({ selected, onDone }: { selected: Transaction[]; onDone: () => void }) {
  const b = useBudget()
  const { household } = b
  const [field, setField] = useState<Field | null>(null)
  const [categoryId, setCategoryId] = useState('')
  const [accountId, setAccountId] = useState('')
  const [ownership, setOwnership] = useState<Ownership>({ type: 'joint', split: { method: 'household-default' } })
  const [paidBy, setPaidBy] = useState(JOINT_PAYER)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const patch: BulkPatch | null =
    field === 'category' ? (categoryId ? { categoryId } : null) : field === 'account' ? { accountId } : field === 'owner' ? { ownership } : field === 'payer' ? { paidBy } : null
  const changes = patch ? countChanged(selected, patch, household.categories) : 0
  const kinds = new Set(selected.filter((t) => t.type === 'expense' || t.type === 'income').map((t) => t.type))
  const categories = household.categories.filter((c) => !c.archived && (kinds.size !== 1 || c.kind === (kinds.has('income') ? 'income' : 'expense')))
  const skipped = patch && field === 'category' ? selected.length - selected.filter((t) => applyBulkPatch(t, patch, household.categories).categoryId === categoryId).length : 0

  const apply = async () => {
    if (!patch) return
    if (await b.bulkUpdate(selected, { type: 'edit', patch })) onDone()
  }
  const remove = async () => {
    if (await b.bulkUpdate(selected, { type: 'delete' })) onDone()
  }

  return (
    <div className="bulk-bar" role="region" aria-label="Bulk edit">
      <strong>{selected.length} selected</strong>
      <div className="row">
        <button className="btn btn-sm" disabled={selected.length === 0} onClick={() => setField('category')}>
          Category…
        </button>
        <button className="btn btn-sm" disabled={selected.length === 0} onClick={() => setField('account')}>
          Account…
        </button>
        <button className="btn btn-sm" disabled={selected.length === 0} onClick={() => setField('owner')}>
          Whose cost…
        </button>
        <button className="btn btn-sm" disabled={selected.length === 0} onClick={() => setField('payer')}>
          Paid by…
        </button>
        <button className="btn btn-sm btn-danger" disabled={selected.length === 0} onClick={() => setConfirmDelete(true)}>
          Delete…
        </button>
        <button className="btn btn-sm btn-ghost" onClick={onDone}>
          Cancel
        </button>
      </div>

      {field && (
        <Modal
          title={`Change ${field === 'owner' ? 'whose cost' : field === 'payer' ? 'who paid' : field} for ${selected.length} ${selected.length === 1 ? 'entry' : 'entries'}`}
          onClose={() => setField(null)}
          footer={
            <>
              <span className="small muted">{patch ? `${changes} of ${selected.length} will change` : 'Choose a value'}</span>
              <button className="btn btn-primary" disabled={!patch || changes === 0 || b.saving} onClick={apply}>
                Apply
              </button>
            </>
          }
        >
          {field === 'category' && (
            <>
              <CategorySelect value={categoryId} onChange={setCategoryId} categories={categories} />
              {skipped > 0 && categoryId && <Alert kind="info">{skipped} selected entries are a different kind (e.g. income vs expense) and keep their category.</Alert>}
            </>
          )}
          {field === 'account' && <AccountSelect value={accountId} onChange={setAccountId} placeholder="— No account —" />}
          {field === 'owner' && (
            <>
              <OwnershipPicker value={ownership} onChange={setOwnership} people={household.people} jointLabel="👫 Shared" />
              <span className="small muted">Income and transfers keep their owner.</span>
            </>
          )}
          {field === 'payer' && <PayerPicker value={paidBy} onChange={setPaidBy} people={household.people} />}
          {b.error && <Alert>{b.error}</Alert>}
        </Modal>
      )}
      {confirmDelete && (
        <Modal
          title={`Delete ${selected.length} ${selected.length === 1 ? 'entry' : 'entries'}?`}
          onClose={() => setConfirmDelete(false)}
          footer={
            <>
              <button className="btn" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
              <button className="btn btn-danger" disabled={b.saving} onClick={remove}>
                Delete {selected.length}
              </button>
            </>
          }
        >
          <ul className="fix-preview small">
            {selected.slice(0, 8).map((t) => (
              <li key={t.id}>
                {t.date} · {t.description || 'Entry'}
              </li>
            ))}
            {selected.length > 8 && <li>…and {selected.length - 8} more</li>}
          </ul>
          <span className="small muted">Regular (recurring) items aren’t affected – only one-off entries can be selected.</span>
        </Modal>
      )}
    </div>
  )
}
