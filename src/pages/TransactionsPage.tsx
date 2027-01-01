import { useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { EntryForm } from '../components/EntryForm'
import { BulkBar } from '../components/BulkBar'
import { FilterButton } from '../components/Filters'
import { bucketIcon, categoryIcon } from '../components/icons'
import { MonthCalendar, type CalendarItem } from '../components/MonthCalendar'
import { OccurrenceDialog } from '../components/OccurrenceDialog'
import { Card, EmptyState, Money, OwnershipBadge, PayerChip, Segmented } from '../components/ui'
import { formatDate, monthLabel, monthOf } from '../domain/dates'
import { formatMoney } from '../domain/money'
import type { ScheduledEntry } from '../domain/scheduled'
import type { Transaction, TransactionType } from '../domain/schema'
import { scopedAmount } from '../domain/splits'
import { useBudget } from '../state/budget'
import { loadPrefs, savePrefs } from '../state/prefs'

type Row = { t: Transaction; entry?: ScheduledEntry; visible: number }

/** Re-reads the address (search / drill-down links) when it changes while already on this page. */
export function TransactionsPage() {
  const { search } = useLocation()
  return <TransactionsPageInner key={search} />
}

function TransactionsPageInner() {
  const b = useBudget()
  const { household, months, scope, ctx, today } = b
  // Drill-down from charts / KPIs / search: temporary filters in the URL (the saved filters aren't touched).
  const [params, setParams] = useSearchParams()
  const drill = { category: params.get('category') ?? '', group: params.get('group') ?? '', goal: params.get('goal') ?? '', owner: params.get('owner') ?? '' }
  const [month, setMonth] = useState<string>(
    () => params.get('month') ?? (!params.get('q') && months.includes(monthOf(today)) ? monthOf(today) : 'all'),
  )
  const [type, setType] = useState<TransactionType | 'all'>(() => (params.get('type') as TransactionType | null) ?? 'all')
  const [query, setQuery] = useState(() => params.get('q') ?? '')
  const [includeRecurring, setIncludeRecurring] = useState(() => params.get('recurring') === '1' || (loadPrefs().includeRecurring ?? false))
  const [showUpcoming, setShowUpcoming] = useState(false)
  const [showSkipped, setShowSkipped] = useState(false)
  const [view, setView] = useState<'list' | 'calendar'>(() => loadPrefs().transactionsView ?? 'list')
  const [calMonth, setCalMonth] = useState<string>(() => (months.includes(monthOf(today)) ? monthOf(today) : months[0]))
  const [selectedDay, setSelectedDay] = useState<string | null>(() => (months.includes(monthOf(today)) ? today : null))
  const [editing, setEditing] = useState<Transaction | null>(null)
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [occurrence, setOccurrence] = useState<ScheduledEntry | null>(null)

  const category = (id?: string) => household.categories.find((c) => c.id === id)
  const bucket = (id?: string) => household.buckets.find((x) => x.id === id)
  const person = (id: string) => household.people.find((p) => p.id === id)
  const account = (id?: string) => household.accounts.find((a) => a.id === id)
  const destination = (t: Transaction) => t.toAccountId ?? (t.bucketId ? bucket(t.bucketId)?.accountId : undefined)
  const q = query.trim().toLowerCase()
  const ownerKey = (t: Transaction) => (t.ownership.type === 'joint' ? 'shared' : t.ownership.personId)
  const inDrill = (t: Transaction) =>
    (!drill.category || t.categoryId === drill.category) &&
    (!drill.group || category(t.categoryId)?.group === drill.group) &&
    (!drill.goal || t.bucketId === drill.goal) &&
    (!drill.owner || ownerKey(t) === drill.owner)
  const drillLabel = [
    drill.category && (category(drill.category)?.name ?? 'Category'),
    drill.group,
    drill.goal && (bucket(drill.goal)?.name ?? 'Goal'),
    drill.owner && (drill.owner === 'shared' ? 'Shared' : (person(drill.owner)?.name ?? 'Person')),
  ]
    .filter(Boolean)
    .join(' · ')

  const isCal = view === 'calendar'
  const candidates: Array<Omit<Row, 'visible'>> = [
    ...b.filtered.transactions.map((t) => ({ t })),
    ...b.filtered.scheduled
      .filter((e) =>
        isCal ? !e.skipped : includeRecurring && (showUpcoming || e.date <= today) && (showSkipped || !e.skipped),
      )
      .map((e) => ({ t: e.tx, entry: e })),
  ]
  const shownMonth = isCal ? calMonth : month
  const rows: Row[] = candidates
    .filter(({ t }) => shownMonth === 'all' || monthOf(t.date) === shownMonth)
    .filter(({ t }) => type === 'all' || t.type === type)
    .filter(({ t }) => inDrill(t))
    .filter(({ t }) => !q || `${t.description} ${t.notes ?? ''} ${category(t.categoryId)?.name ?? ''}`.toLowerCase().includes(q))
    .map((r) => ({ ...r, visible: r.t.type === 'transfer' ? r.t.amount : scopedAmount(r.t.amount, r.t.ownership, scope, ctx) }))
    .filter((r) => r.visible !== 0)
    .sort((x, y) => y.t.date.localeCompare(x.t.date))

  const counted = rows.filter((r) => !r.entry || (!r.entry.skipped && (isCal || r.entry.date <= today)))
  const totals = counted.reduce(
    (acc, { t, visible }) => {
      acc[t.type] += visible
      return acc
    },
    { expense: 0, income: 0, savings: 0, transfer: 0 },
  )
  const byDay = new Map<string, Row[]>()
  for (const r of rows) byDay.set(r.t.date, [...(byDay.get(r.t.date) ?? []), r])

  const titleOf = (t: Transaction) =>
    t.description || category(t.categoryId)?.name || bucket(t.bucketId)?.name || (t.type === 'transfer' ? 'Transfer' : '')

  const renderRow = ({ t, entry, visible }: Row) => {
    const isUpcoming = !!entry && entry.date > today
    const icon = t.type === 'transfer' ? '↔️' : t.type === 'savings' ? bucketIcon(bucket(t.bucketId)) : categoryIcon(category(t.categoryId))
    const accent = t.ownership.type === 'joint' ? 'var(--joint)' : person(t.ownership.personId)?.colour
    return (
      <button
        key={t.id}
        className={`tx-row ${entry?.skipped ? 'is-skipped' : ''} ${isUpcoming ? 'is-upcoming' : ''} ${selecting ? 'has-check' : ''}`}
        style={{ borderLeftColor: accent }}
        disabled={selecting && !!entry}
        onClick={() => {
          if (!selecting) return entry ? setOccurrence(entry) : setEditing(t)
          if (!entry) setPicked((p) => new Set(p.has(t.id) ? [...p].filter((x) => x !== t.id) : [...p, t.id]))
        }}
      >
        {selecting && (
          <input type="checkbox" className="tx-check" aria-label={`Select ${t.description}`} checked={picked.has(t.id)} disabled={!!entry} readOnly tabIndex={-1} />
        )}
        <span className="tx-icon" aria-hidden>
          {icon}
        </span>
        <span className="tx-main">
          <span className="tx-title">
            {entry && <span title="Regular series">🔁 </span>}
            {titleOf(t)}
          </span>
          <span className="tx-meta small muted">
            {t.type === 'transfer' ? (
              <span>
                {account(t.accountId)?.name ?? '?'} → {account(t.toAccountId)?.name ?? '?'}
              </span>
            ) : (
              <>
                <span>{t.type === 'savings' ? `Savings › ${bucket(t.bucketId)?.name ?? ''}` : category(t.categoryId)?.name}</span>
                <OwnershipBadge ownership={t.ownership} people={household.people} ctx={ctx} />
                <span className="row" style={{ gap: 4 }}>
                  {t.type === 'income' ? 'to' : t.type === 'savings' ? 'from' : 'paid by'}{' '}
                  <PayerChip payerId={t.paidBy} people={household.people} />
                </span>
                {account(t.type === 'savings' ? destination(t) : t.accountId) && (
                  <span>· {account(t.type === 'savings' ? destination(t) : t.accountId)!.name}</span>
                )}
              </>
            )}
            {isUpcoming && <span className="chip">Upcoming</span>}
            {entry?.skipped && <span className="chip">Skipped</span>}
            {entry?.edited && <span className="chip">Edited</span>}
          </span>
        </span>
        <span className="tx-amount">
          <span className={`num ${t.type === 'income' ? 'pos' : ''}`} style={{ fontWeight: 700 }}>
            {t.type === 'income' ? '+' : t.type === 'transfer' ? '' : '−'}
            {formatMoney(visible)}
          </span>
          {visible !== t.amount && <span className="small muted num">of {formatMoney(t.amount)}</span>}
        </span>
      </button>
    )
  }

  const iconOf = (t: Transaction) =>
    t.type === 'transfer' ? '↔️' : t.type === 'savings' ? bucketIcon(bucket(t.bucketId)) : categoryIcon(category(t.categoryId))
  const calendarItems = new Map<string, CalendarItem[]>()
  if (isCal)
    for (const r of [...rows].reverse())
      calendarItems.set(r.t.date, [
        ...(calendarItems.get(r.t.date) ?? []),
        {
          key: r.t.id,
          icon: iconOf(r.t),
          title: titleOf(r.t),
          label: `${titleOf(r.t)} ${formatMoney(r.visible)}${r.t.date > today ? ' (upcoming)' : ''}`,
          amount: r.visible,
          tone: r.t.type === 'income' ? 'in' : r.t.type === 'expense' ? 'out' : r.t.type === 'savings' ? 'save' : 'move',
          upcoming: r.t.date > today,
        },
      ])
  const toneOrder = { in: 0, out: 1, save: 2, move: 3 }
  for (const list of calendarItems.values()) list.sort((x, y) => toneOrder[x.tone] - toneOrder[y.tone] || y.amount - x.amount)
  const moveMonth = (delta: number) => {
    const next = months[months.indexOf(calMonth) + delta]
    if (!next) return
    setCalMonth(next)
    setSelectedDay(monthOf(today) === next ? today : null)
  }

  return (
    <>
      <div className="page-header">
        <h1>Transactions</h1>
        <div className="row small">
          {isCal ? <span className="muted">{monthLabel(calMonth)} incl. upcoming:</span> : !includeRecurring && <span className="muted">One-off:</span>}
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

      {drillLabel && (
        <div className="drill-bar">
          <span className="chip filter-chip">
            🔎 {drillLabel}
            <button type="button" aria-label="Show all transactions"
              onClick={() => {
                setParams({})
                setType('all')
              }}
            >
              ✕
            </button>
          </span>
        </div>
      )}
      <Card>
        <div className="row" style={{ marginBottom: 10 }}>
          <Segmented
            label="View"
            value={view}
            onChange={(v) => {
              setView(v)
              savePrefs({ transactionsView: v })
            }}
            options={[
              { value: 'list', label: '☰ List' },
              { value: 'calendar', label: '📅 Calendar' },
            ]}
          />
          {!isCal && (
            <button
              className={`btn btn-sm ${selecting ? 'btn-primary' : ''}`}
              onClick={() => {
                setSelecting((v) => !v)
                setPicked(new Set())
              }}
            >
              ☑ Select
            </button>
          )}
        </div>
        {selecting && !isCal && (
          <BulkBar
            selected={rows.filter((r) => !r.entry && picked.has(r.t.id)).map((r) => r.t)}
            onDone={() => {
              setSelecting(false)
              setPicked(new Set())
            }}
          />
        )}
        <div className="filter-grid">
          {!isCal && (
          <select className="input" aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value="all">Whole financial year</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m, 'long')}
              </option>
            ))}
          </select>
          )}
          <select className="input" aria-label="Type" value={type} onChange={(e) => setType(e.target.value as TransactionType | 'all')}>
            <option value="all">All types</option>
            <option value="expense">Expenses</option>
            <option value="income">Income</option>
            <option value="savings">Savings</option>
            <option value="transfer">Transfers</option>
          </select>
          <input className="input" type="search" placeholder="Search…" aria-label="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
          <FilterButton label="Account & category" />
        </div>
        {isCal ? (
          <p className="small muted" style={{ margin: '10px 0 0' }}>
            The calendar shows one-off entries and every regular item (🔁), including upcoming ones. Tap a day to see its entries.
          </p>
        ) : (
        <div className="row small" style={{ marginTop: 10 }}>
          <Segmented
            label="Show"
            value={includeRecurring ? 'all' : 'oneoff'}
            onChange={(v) => {
              setIncludeRecurring(v === 'all')
              savePrefs({ includeRecurring: v === 'all' })
            }}
            options={[
              { value: 'oneoff', label: 'One-off entries' },
              { value: 'all', label: 'Include recurring 🔁' },
            ]}
          />
          {includeRecurring ? (
            <>
              <label className="row">
                <input type="checkbox" checked={showUpcoming} onChange={(e) => setShowUpcoming(e.target.checked)} /> Upcoming
              </label>
              <label className="row">
                <input type="checkbox" checked={showSkipped} onChange={(e) => setShowSkipped(e.target.checked)} /> Skipped
              </label>
            </>
          ) : (
            <span className="muted">
              Pay, bills and other regular items are counted automatically – manage them on <Link to="/recurring">Recurring</Link>.
            </span>
          )}
        </div>
        )}
      </Card>

      {isCal ? (
        <>
          <Card>
            <MonthCalendar
              month={calMonth}
              items={calendarItems}
              today={today}
              selected={selectedDay}
              onSelect={setSelectedDay}
              onPrev={months.indexOf(calMonth) > 0 ? () => moveMonth(-1) : undefined}
              onNext={months.indexOf(calMonth) < months.length - 1 ? () => moveMonth(1) : undefined}
            />
          </Card>
          {selectedDay && monthOf(selectedDay) === calMonth && (
            <Card title={formatDate(selectedDay)}>
              {(byDay.get(selectedDay) ?? []).length === 0 ? (
                <EmptyState title="Nothing on this day" />
              ) : (
                (byDay.get(selectedDay) ?? []).map(renderRow)
              )}
            </Card>
          )}
        </>
      ) : (
      <Card>
        {rows.length === 0 ? (
          <EmptyState title="Nothing here yet">
            Use “+ Add” for one-off spending. Regular income and bills live on <Link to="/recurring">Recurring</Link>
            {!includeRecurring && ' – or switch to “Include recurring” above'}.
          </EmptyState>
        ) : (
          [...byDay.entries()].map(([date, items]) => (
            <div key={date}>
              <div className="tx-day">{formatDate(date)}</div>
              {items.map(renderRow)}
            </div>
          ))
        )}
      </Card>
      )}
      {editing && <EntryForm existing={editing} onClose={() => setEditing(null)} />}
      {occurrence && <OccurrenceDialog entry={occurrence} onClose={() => setOccurrence(null)} />}
    </>
  )
}
