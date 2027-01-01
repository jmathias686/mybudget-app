import { useMemo, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { EntryForm } from '../components/EntryForm'
import { FilterButton } from '../components/Filters'
import { bucketIcon, categoryIcon } from '../components/icons'
import { MoneyInput } from '../components/inputs'
import { LoanRepaymentCheck } from '../components/LoanRepaymentCheck'
import { PlanRollover } from '../components/PlanRollover'
import { SeriesDetail } from '../components/SeriesDetail'
import { Card, EmptyState, Money, Segmented, Stat } from '../components/ui'
import { dayNumber, formatDate } from '../domain/dates'
import { matchesSeries } from '../domain/filters'
import { collapseChains, summariseSeries, type SeriesSummary } from '../domain/insights'
import { formatMoney, formatPct, parseMoney, sum } from '../domain/money'
import { investedBy } from '../domain/projections'
import { FREQUENCY_LABELS } from '../domain/recurrence'
import { seriesOwnership, type SeriesKind } from '../domain/scheduled'
import type { Allocation, IncomeSource, RecurringItem, TransferSeries } from '../domain/schema'
import { scopedAmount } from '../domain/splits'
import { useBudget } from '../state/budget'

type TypeFilter = 'all' | SeriesKind
type StatusFilter = 'current' | 'all' | 'ended'
type Sort = 'next' | 'cost' | 'name'

const GROUPS: Array<{ kind: SeriesKind; title: string }> = [
  { kind: 'incomes', title: 'Income' },
  { kind: 'recurring', title: 'Bills & regular expenses' },
  { kind: 'allocations', title: 'Savings & spending money' },
  { kind: 'transfers', title: 'Transfers between accounts' },
]

function relative(date: string | null, today: string) {
  if (!date) return null
  const d = dayNumber(date) - dayNumber(today)
  if (d === 0) return 'today'
  if (d === 1) return 'tomorrow'
  if (d < 7) return `in ${d} days`
  return formatDate(date)
}

/** Confirm the actual amount of estimate bills (e.g. power) for past occurrences. */
function NeedsConfirming({ summaries }: { summaries: SeriesSummary[] }) {
  const b = useBudget()
  const rows = summaries.flatMap((s) =>
    s.needsConfirm
      .map((d) => ({ s, entry: b.scheduled.find((e) => e.kind === s.kind && e.itemId === s.item.id && e.originalDate === d) }))
      .filter((x) => x.entry && !x.entry.skipped),
  )
  const [values, setValues] = useState<Record<string, string>>({})
  if (rows.length === 0) return null
  return (
    <Card title={`Confirm actual amounts (${rows.length})`}>
      <p className="small muted" style={{ marginTop: 0 }}>
        These bills vary. Enter what was actually charged so totals and forecasts are right.
      </p>
      {rows.map(({ s, entry }) => {
        const e = entry!
        const value = values[e.key] ?? (e.amount / 100).toFixed(2)
        return (
          <div key={e.key} className="confirm-row">
            <span className="tx-main">
              <span className="tx-title">{s.name}</span>
              <span className="small muted">
                {formatDate(e.date)} · estimated {formatMoney(e.amount)}
              </span>
            </span>
            <MoneyInput value={value} onChange={(v) => setValues({ ...values, [e.key]: v })} ariaLabel={`Actual amount for ${s.name}`} />
            <button
              className="btn btn-sm btn-primary"
              disabled={b.saving}
              onClick={() => {
                const cents = parseMoney(value)
                if (cents === null || cents < 0) return
                void b.editOccurrence(e, { ...(s.item.exceptions?.[e.originalDate] ?? {}), amount: cents })
              }}
            >
              Confirm
            </button>
          </div>
        )
      })}
    </Card>
  )
}

/** Re-reads the address (search / drill-down links) when it changes while already on this page. */
export function RecurringPage() {
  const { search } = useLocation()
  return <RecurringPageInner key={search} />
}

function RecurringPageInner() {
  const b = useBudget()
  const { household, plans, fy, today, scope, ctx, filters } = b
  const [type, setType] = useState<TypeFilter>('all')
  const [status, setStatus] = useState<StatusFilter>('current')
  const [sort, setSort] = useState<Sort>('next')
  const [view, setView] = useState<'list' | 'cost'>('list')
  const [params] = useSearchParams()
  const [query, setQuery] = useState(() => params.get('q') ?? '')
  const [open, setOpen] = useState<SeriesSummary | null>(null)
  const [adding, setAdding] = useState(false)

  const allSummaries = useMemo(
    () => summariseSeries(plans, fy, household, today).filter((s) => matchesSeries(s.kind, s.item, filters, household)),
    [plans, fy, household, today, filters],
  )
  const summaries = useMemo(() => collapseChains(allSummaries, today), [allSummaries, today])
  const scoped = (s: SeriesSummary, v: number) => scopedAmount(v, seriesOwnership(s.kind, s.item), scope, ctx)

  const iconOf = (s: SeriesSummary) => {
    if (s.kind === 'transfers') return '↔️'
    if (s.kind === 'allocations') return bucketIcon(household.buckets.find((x) => x.id === (s.item as Allocation).bucketId))
    const cat = household.categories.find((c) => c.id === (s.item as RecurringItem | IncomeSource).categoryId)
    return s.loanId ? '🏦' : cat ? categoryIcon(cat) : s.kind === 'incomes' ? '💼' : '🧾'
  }
  const account = (id?: string) => household.accounts.find((a) => a.id === id)?.name
  const q = query.trim().toLowerCase()

  const visible = summaries
    .filter((s) => (type === 'all' ? true : s.kind === type))
    .filter((s) => (status === 'all' ? true : status === 'ended' ? s.status === 'ended' : s.status !== 'ended'))
    .filter((s) => !q || `${s.name} ${s.item.notes ?? ''}`.toLowerCase().includes(q))
    .filter((s) => scope.kind === 'household' || scoped(s, s.amount) !== 0)
    .sort((x, y) =>
      sort === 'name'
        ? x.name.localeCompare(y.name)
        : sort === 'cost'
          ? scoped(y, y.annual) - scoped(x, x.annual)
          : (x.next ?? '9999').localeCompare(y.next ?? '9999'),
    )

  const current = summaries.filter((s) => s.status !== 'ended')
  const perMonth = (kind: SeriesKind) => sum(current.filter((s) => s.kind === kind).map((s) => scoped(s, s.monthly)))
  const invested = sum(
    current
      .filter((s) => s.kind === 'transfers')
      .map((s) => {
        const tr = s.item as TransferSeries
        return investedBy(tr.fromAccountId, tr.toAccountId, household, s.monthly)
      }),
  )
  const isSpendingBudget = (s: SeriesSummary) =>
    s.kind === 'allocations' && household.buckets.find((x) => x.id === (s.item as Allocation).bucketId)?.kind === 'spending'
  const income = perMonth('incomes')
  const bills = perMonth('recurring')
  const budgets = sum(current.filter(isSpendingBudget).map((s) => scoped(s, s.monthly)))
  const saved = perMonth('allocations') - budgets + invested
  const billsList = summaries.filter((s) => s.kind === 'recurring' && s.status !== 'ended')
  const billsAnnual = sum(billsList.map((s) => scoped(s, s.annual)))

  const row = (s: SeriesSummary) => {
    const monthly = scoped(s, s.monthly)
    const annual = scoped(s, s.annual)
    const it = s.item as RecurringItem & TransferSeries
    const acct = s.kind === 'transfers' ? `${account(it.fromAccountId) ?? '?'} → ${account(it.toAccountId) ?? '?'}` : account(it.accountId)
    const change = s.previousAmount !== null ? (s.amount - s.previousAmount) / Math.max(1, s.previousAmount) : null
    return (
      <button key={`${s.kind}:${s.item.id}`} className={`plan-row ${s.status === 'ended' ? 'is-ended' : ''}`} onClick={() => setOpen(s)}>
        <span className="tx-icon" aria-hidden>
          {iconOf(s)}
        </span>
        <span className="tx-main">
          <span className="tx-title">{s.name}</span>
          <span className="tx-meta small muted">
            <span>
              {FREQUENCY_LABELS[s.item.schedule.frequency]} · {formatMoney(s.amount)}
            </span>
            {s.status !== 'ended' && s.next && <span>· next {relative(s.next, today)}</span>}
            {acct && <span>· {acct}</span>}
            {s.status === 'upcoming' && <span className="chip">Starts {formatDate(s.item.schedule.startDate)}</span>}
            {s.status === 'ended' && <span className="chip">Ended {formatDate(s.item.schedule.endDate!)}</span>}
            {s.status === 'active' && s.item.schedule.endDate && !s.upcomingChange && <span className="chip">Ends {formatDate(s.item.schedule.endDate)}</span>}
            {s.item.estimate && <span className="chip">Estimate</span>}
            {s.upcomingChange && (
              <span className="chip">
                → {formatMoney(s.upcomingChange.amount)} from {formatDate(s.upcomingChange.from)}
              </span>
            )}
            {s.loanId && <span className="chip">🏠 Loan</span>}
            {change !== null && change !== 0 && (
              <span className={`chip ${change > 0 ? 'neg' : 'pos'}`}>
                {change > 0 ? '▲' : '▼'} from {formatMoney(s.previousAmount!)} ({formatPct(Math.abs(change), 1)})
              </span>
            )}
          </span>
        </span>
        <span className="tx-amount">
          <span className="num" style={{ fontWeight: 700 }}>
            {view === 'cost' ? formatMoney(annual, { cents: false }) : formatMoney(monthly, { cents: false })}
            <span className="small muted">{view === 'cost' ? '/yr' : '/mo'}</span>
          </span>
          <span className="small muted num">
            {view === 'cost'
              ? `${formatPct(billsAnnual ? annual / billsAnnual : 0)} of bills`
              : `${formatMoney(annual, { cents: false })}/yr`}
          </span>
        </span>
      </button>
    )
  }

  return (
    <>
      <div className="page-header">
        <h1>Recurring</h1>
        <button className="btn btn-primary" onClick={() => setAdding(true)}>
          + New recurring
        </button>
      </div>
      <PlanRollover />
      <LoanRepaymentCheck />

      <div className="grid grid-kpi">
        <Stat label="Income" value={<Money cents={income} />} sub={`per month · ${formatMoney(income * 12, { cents: false })}/yr`} />
        <Stat label="Bills" value={<Money cents={bills} />} sub={`per month · ${formatMoney(bills * 12, { cents: false })}/yr`} />
        <Stat label="Savings" value={<Money cents={saved} />} sub="per month, into goals & investments" />
        <Stat label="Spending money" value={<Money cents={budgets} />} sub="per month, for everyday & one-off spending" />
        <Stat
          label="Not yet planned"
          value={<Money cents={income - bills - saved - budgets} tone />}
          sub="per month – income without a job yet (see Plan → Money plan)"
        />
      </div>

      <NeedsConfirming summaries={allSummaries} />

      <Card>
        <div className="stack" style={{ gap: 10 }}>
          <Segmented
            label="Type"
            value={type}
            onChange={setType}
            options={[
              { value: 'all', label: 'All' },
              { value: 'incomes', label: 'Income' },
              { value: 'recurring', label: 'Bills' },
              { value: 'allocations', label: 'Savings' },
              { value: 'transfers', label: 'Transfers' },
            ]}
          />
          <div className="filter-grid">
            <input className="input" type="search" placeholder="Search…" aria-label="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select className="input" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
              <option value="current">Active & upcoming</option>
              <option value="ended">Ended</option>
              <option value="all">All</option>
            </select>
            <select className="input" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="next">Sort: next date</option>
              <option value="cost">Sort: biggest cost</option>
              <option value="name">Sort: name</option>
            </select>
            <FilterButton label="Account & category" />
            <Segmented
              label="View"
              value={view}
              onChange={(v) => {
                setView(v)
                if (v === 'cost') {
                  setType('recurring')
                  setSort('cost')
                }
              }}
              options={[
                { value: 'list', label: 'Monthly' },
                { value: 'cost', label: 'Yearly cost' },
              ]}
            />
          </div>
        </div>
      </Card>

      {visible.length === 0 ? (
        <Card>
          <EmptyState title="Nothing here">
            Use “+ New recurring” for pay, bills, savings or transfers that repeat – they’re then counted automatically.
          </EmptyState>
        </Card>
      ) : view === 'cost' || type !== 'all' ? (
        <Card title={view === 'cost' ? `Yearly cost of bills · ${formatMoney(billsAnnual, { cents: false })}` : undefined}>{visible.map(row)}</Card>
      ) : (
        GROUPS.map(({ kind, title }) => {
          const list = visible.filter((s) => s.kind === kind)
          if (list.length === 0) return null
          return (
            <Card key={kind} title={title} actions={<span className="muted small">{formatMoney(sum(list.filter((s) => s.status !== 'ended').map((s) => scoped(s, s.monthly))), { cents: false })}/mo</span>}>
              {list.map(row)}
            </Card>
          )
        })
      )}

      {open && (
        <SeriesDetail
          summary={summaries.find((s) => s.kind === open.kind && s.item.id === open.item.id) ?? open}
          icon={iconOf(open)}
          onClose={() => setOpen(null)}
        />
      )}
      {adding && <EntryForm defaultRepeat="monthly" onClose={() => setAdding(false)} />}
    </>
  )
}
