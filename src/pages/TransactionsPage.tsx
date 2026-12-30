import { useState } from 'react'
import { TransactionForm } from '../components/forms'
import { Card, EmptyState, Money, OwnershipBadge, PersonChip } from '../components/ui'
import { formatDate, monthLabel, monthOf } from '../domain/dates'
import { formatMoney } from '../domain/money'
import type { Transaction, TransactionType } from '../domain/schema'
import { scopedAmount } from '../domain/splits'
import { useBudget } from '../state/budget'

export function TransactionsPage() {
  const b = useBudget()
  const { household, months, scope, ctx, today } = b
  const [month, setMonth] = useState<string>(() => (months.includes(monthOf(today)) ? monthOf(today) : 'all'))
  const [type, setType] = useState<TransactionType | 'all'>('all')
  const [categoryId, setCategoryId] = useState('all')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Transaction | null>(null)

  const catName = (id?: string) => household.categories.find((c) => c.id === id)?.name
  const bucketName = (id?: string) => household.buckets.find((x) => x.id === id)?.name
  const accountName = (id?: string) => household.accounts.find((x) => x.id === id)?.name

  const q = query.trim().toLowerCase()
  const rows = b.transactions
    .filter((t) => month === 'all' || monthOf(t.date) === month)
    .filter((t) => type === 'all' || t.type === type)
    .filter((t) => categoryId === 'all' || t.categoryId === categoryId)
    .filter((t) => !q || `${t.description} ${t.notes ?? ''} ${catName(t.categoryId) ?? ''}`.toLowerCase().includes(q))
    .map((t) => ({ t, visible: scopedAmount(t.amount, t.ownership, scope, ctx) }))
    .filter((r) => r.visible !== 0)
    .sort((x, y) => y.t.date.localeCompare(x.t.date))

  const totals = rows.reduce(
    (acc, { t, visible }) => {
      acc[t.type] += visible
      return acc
    },
    { expense: 0, income: 0, savings: 0 },
  )
  const byDay = new Map<string, typeof rows>()
  for (const r of rows) byDay.set(r.t.date, [...(byDay.get(r.t.date) ?? []), r])

  return (
    <>
      <div className="page-header">
        <h1>Transactions</h1>
        <div className="row small">
          <span>
            In <Money cents={totals.income} />
          </span>
          <span>
            Out <Money cents={totals.expense} />
          </span>
          <span>
            Saved <Money cents={totals.savings} />
          </span>
        </div>
      </div>

      <Card>
        <div className="form-grid">
          <select className="input" aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value="all">Whole financial year</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m, 'long')}
              </option>
            ))}
          </select>
          <select className="input" aria-label="Type" value={type} onChange={(e) => setType(e.target.value as TransactionType | 'all')}>
            <option value="all">All types</option>
            <option value="expense">Expenses</option>
            <option value="income">Income</option>
            <option value="savings">Savings</option>
          </select>
          <select className="input" aria-label="Category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="all">All categories</option>
            {household.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.group} › {c.name}
              </option>
            ))}
          </select>
          <input className="input" type="search" placeholder="Search…" aria-label="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </Card>

      <Card>
        {rows.length === 0 ? (
          <EmptyState title="No transactions match">Use “+ Add” to record income, an expense or a savings transfer.</EmptyState>
        ) : (
          [...byDay.entries()].map(([date, items]) => (
            <div key={date}>
              <div className="tx-day">{formatDate(date)}</div>
              {items.map(({ t, visible }) => {
                const payer = household.people.find((p) => p.id === t.paidBy)
                const sign = t.type === 'income' ? '+' : '−'
                return (
                  <button
                    key={t.id}
                    className="tx-row"
                    style={{ borderLeftColor: t.ownership.type === 'joint' ? 'var(--joint)' : payer?.colour }}
                    onClick={() => setEditing(t)}
                  >
                    <div>
                      <div className="tx-title">{t.description || catName(t.categoryId) || bucketName(t.bucketId)}</div>
                      <div className="row small muted" style={{ marginTop: 4 }}>
                        <span>{t.type === 'savings' ? `Savings › ${bucketName(t.bucketId) ?? ''}` : catName(t.categoryId)}</span>
                        {accountName(t.accountId) && <span>· {accountName(t.accountId)}</span>}
                        <OwnershipBadge ownership={t.ownership} people={household.people} ctx={ctx} />
                        <span className="hide-mobile">
                          paid by <PersonChip person={payer} />
                        </span>
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div className={`num ${t.type === 'income' ? 'pos' : ''}`} style={{ fontWeight: 700 }}>
                        {sign}
                        {formatMoney(visible)}
                      </div>
                      {visible !== t.amount && <div className="small muted num">of {formatMoney(t.amount)}</div>}
                    </div>
                  </button>
                )
              })}
            </div>
          ))
        )}
      </Card>
      {editing && <TransactionForm existing={editing} onClose={() => setEditing(null)} />}
    </>
  )
}
