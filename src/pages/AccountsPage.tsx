import { useState } from 'react'
import { AccountForm } from '../components/AccountForm'
import { ACCOUNT_KIND_LABELS, KIND_ICON } from '../components/accountMeta'
import { ForecastCard } from '../components/Forecast'
import { AllocationForm, TransferForm } from '../components/forms'
import { bucketIcon, categoryIcon } from '../components/icons'
import { Card, EmptyState, Modal, Money, PayerChip, Progress, Stat } from '../components/ui'
import { flowFor, goalBalance, isLiability, summariseAccounts } from '../domain/accounts'
import { NO_ACCOUNT } from '../domain/filters'
import { formatDate, monthLabel, monthOf } from '../domain/dates'
import { formatMoney, sum } from '../domain/money'
import { amountInMonth, FREQUENCY_LABELS, nextOccurrence } from '../domain/recurrence'
import type { Account, Allocation, TransferSeries } from '../domain/schema'
import { useBudget } from '../state/budget'

/** Per person: planned "spendable" budget this month vs their own one-off spending. */
function useSpendable(month: string) {
  const b = useBudget()
  const { household, plan, transactions, scope } = b
  const people = household.people.filter((p) => scope.kind === 'household' || (scope.kind === 'person' && scope.personId === p.id))
  return people.map((p) => {
    const budgetIds = new Set(
      household.buckets.filter((x) => x.kind === 'spending' && x.ownership.type === 'personal' && x.ownership.personId === p.id).map((x) => x.id),
    )
    const budget = sum(plan.allocations.filter((a) => budgetIds.has(a.bucketId)).map((a) => amountInMonth(a, month)))
    const spent = sum(
      transactions
        .filter((t) => t.type === 'expense' && monthOf(t.date) === month && t.ownership.type === 'personal' && t.ownership.personId === p.id)
        .map((t) => t.amount),
    )
    return { person: p, budget, spent, left: budget - spent }
  })
}

function AccountDetail({ account, onClose }: { account: Account; onClose: () => void }) {
  const b = useBudget()
  const { household, actuals, today, months } = b
  const [month, setMonth] = useState(months.includes(monthOf(today)) ? monthOf(today) : months[0])
  const [editing, setEditing] = useState(false)
  const balance = summariseAccounts(household, actuals, b.allActuals, today).balances.get(account.id) ?? 0
  const flows = actuals
    .filter((t) => monthOf(t.date) === month)
    .map((t) => ({ t, flow: flowFor(account.id, t, household) }))
    .filter((x) => x.flow !== 0)
    .sort((x, y) => y.t.date.localeCompare(x.t.date))
  const goals = household.buckets.filter((g) => g.accountId === account.id && !g.archived)
  const name = (id?: string) => household.accounts.find((a) => a.id === id)?.name
  if (editing) return <AccountForm existing={account} onClose={() => setEditing(false)} />

  return (
    <Modal title={`${KIND_ICON[account.kind]} ${account.name}`} onClose={onClose}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <div className="stat-label">{isLiability(account) ? 'Owed' : 'Estimated balance'}</div>
          <div className="stat-value">
            <Money cents={isLiability(account) ? Math.abs(balance) : balance} />
          </div>
          <div className="stat-sub">
            {account.balanceAsOf ? `From ${formatDate(account.balanceAsOf)} balance + recorded flows since` : 'No balance entered yet'}
          </div>
        </div>
        <button className="btn btn-primary btn-sm" onClick={() => setEditing(true)}>
          Update balance / edit
        </button>
      </div>
      {goals.length > 0 && (
        <div className="small">
          Goals held here:{' '}
          {goals.map((g) => (
            <span key={g.id} className="chip" style={{ marginRight: 4 }}>
              {bucketIcon(g)} {g.name} {formatMoney(goalBalance(g, actuals), { cents: false })}
            </span>
          ))}
        </div>
      )}
      <div className="month-strip" role="group" aria-label="Month">
        {months.map((m) => (
          <button key={m} className="choice" aria-pressed={m === month} onClick={() => setMonth(m)}>
            {monthLabel(m, 'short-year')}
          </button>
        ))}
      </div>
      <div className="row small">
        <span>
          In <Money cents={sum(flows.filter((f) => f.flow > 0).map((f) => f.flow))} />
        </span>
        <span>
          Out <Money cents={Math.abs(sum(flows.filter((f) => f.flow < 0).map((f) => f.flow)))} />
        </span>
      </div>
      {flows.length === 0 ? (
        <EmptyState title="Nothing recorded for this account this month">
          Choose this account on income, bills, savings and transfers to track its money.
        </EmptyState>
      ) : (
        <div>
          {flows.map(({ t, flow }) => (
            <div key={t.id} className="plan-row" style={{ cursor: 'default' }}>
              <span className="tx-icon" aria-hidden>
                {t.type === 'transfer' ? '↔️' : t.type === 'savings' ? '🏦' : categoryIcon(household.categories.find((c) => c.id === t.categoryId))}
              </span>
              <span className="tx-main">
                <span className="tx-title">{t.description}</span>
                <span className="tx-meta small muted">
                  {formatDate(t.date)}
                  {t.type === 'transfer' && ` · ${flow > 0 ? `from ${name(t.accountId)}` : `to ${name(t.toAccountId)}`}`}
                  {t.id.includes(':') && ' · 🔁 scheduled'}
                </span>
              </span>
              <span className={`num ${flow > 0 ? 'pos' : ''}`} style={{ fontWeight: 700 }}>
                {flow > 0 ? '+' : '−'}
                {formatMoney(Math.abs(flow))}
              </span>
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}

export function AccountsPage() {
  const b = useBudget()
  const { household, actuals, allActuals, today, plan, scope } = b
  const month = monthOf(today)
  const summary = summariseAccounts(household, actuals, allActuals, today, { account: b.accountVisible, goal: b.goalVisible })
  const narrowed = b.filters.accountIds.length > 0 || scope.kind !== 'household'
  const spendable = useSpendable(month)
  const [open, setOpen] = useState<Account | null>(null)
  const [adding, setAdding] = useState(false)
  const [editingTransfer, setEditingTransfer] = useState<TransferSeries | 'new' | null>(null)
  const [editingAlloc, setEditingAlloc] = useState<Allocation | null>(null)
  const owners: Array<[string, string]> = [...household.people.map((p) => [p.id, p.name] as [string, string]), ['joint', 'joint']]
  const ownerOf = (a: Account) => (a.ownership.type === 'joint' ? 'joint' : a.ownership.personId)
  const accName = (id?: string) => household.accounts.find((a) => a.id === id)?.name ?? '—'
  const monthFlow = (id: string) => {
    const flows = actuals.filter((t) => monthOf(t.date) === month).map((t) => flowFor(id, t, household))
    return { inflow: sum(flows.filter((f) => f > 0)), outflow: Math.abs(sum(flows.filter((f) => f < 0))) }
  }
  /** Scheduled money movements touching an account in view (or naming none, unless accounts are filtered). */
  const touchesShown = (ids: Array<string | undefined>) => {
    const named = ids.map((id) => household.accounts.find((a) => a.id === id)).filter((a): a is Account => !!a)
    return named.length === 0 ? b.filters.accountIds.length === 0 || b.filters.accountIds.includes(NO_ACCOUNT) : named.some(b.accountVisible)
  }
  const transfers = (plan.transfers ?? []).filter((t) => touchesShown([t.fromAccountId, t.toAccountId]))
  const goalTransfers = plan.allocations.filter((a) => {
    const goal = household.buckets.find((x) => x.id === a.bucketId)
    return goal?.kind !== 'spending' && touchesShown([a.accountId, goal?.accountId])
  })
  const visibleAccounts = household.accounts.filter((a) => !a.archived && b.accountVisible(a))

  return (
    <>
      <div className="page-header">
        <h1>Accounts</h1>
        <div className="row">
          <button className="btn btn-sm" onClick={() => setEditingTransfer('new')}>
            + Scheduled transfer
          </button>
          <button className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>
            + Add account
          </button>
        </div>
      </div>

      <div className="grid grid-kpi">
        <Stat label="Cash & savings" value={<Money cents={summary.cash} />} sub="Everyday, savings & offset" />
        <Stat label="Investments" value={<Money cents={summary.investments} />} sub="Managed funds, shares & investment" />
        <Stat label="Credit cards" value={<Money cents={summary.creditOwed} />} sub="Owed" />
        <Stat label="Net position" value={<Money cents={summary.cash + summary.investments - summary.creditOwed} tone />} sub="Excludes the mortgage" />
        <Stat
          label="Saved in goals"
          value={<Money cents={summary.goalsSaved} />}
          sub={narrowed ? 'Goals in this view' : 'Across all savings & investment goals'}
        />
      </div>

      {spendable.length > 0 && (
      <Card title={`Spendable – ${monthLabel(month, 'long')}`}>
        {spendable.every((s) => s.budget === 0) ? (
          <EmptyState title="No spending budgets planned">
            Add a regular “Spendable” allocation per person on the Plan page (Savings → spending budget goal).
          </EmptyState>
        ) : (
          <div className="grid grid-2">
            {spendable.map(({ person, budget, spent, left }) => (
              <div key={person.id} className="stack" style={{ gap: 6 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <PayerChip payerId={person.id} people={household.people} />
                  <span className={`num ${left < 0 ? 'neg' : 'pos'}`}>
                    <strong>{formatMoney(left)}</strong> left
                  </span>
                </div>
                <Progress value={budget ? spent / budget : 0} colour={left < 0 ? 'var(--danger)' : person.colour} />
                <span className="small muted">
                  {formatMoney(spent, { cents: false })} of {formatMoney(budget, { cents: false })} spent on personal one-off purchases
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
      )}

      <Card title={narrowed ? 'Accounts in this view' : 'Your accounts'}>
        {household.accounts.filter((a) => !a.archived).length === 0 ? (
          <EmptyState title="No accounts yet" />
        ) : visibleAccounts.length === 0 ? (
          <EmptyState title="No accounts match the filters" />
        ) : (
          owners.map(([owner]) => {
            const list = visibleAccounts.filter((a) => ownerOf(a) === owner)
            if (list.length === 0) return null
            return (
              <div key={owner}>
                <div className="tx-day">
                  <PayerChip payerId={owner} people={household.people} />
                </div>
                {list.map((a) => {
                  const money = summary.balances.get(a.id) ?? 0
                  const { inflow, outflow } = monthFlow(a.id)
                  return (
                    <button key={a.id} className="plan-row" onClick={() => setOpen(a)}>
                      <span className="tx-icon" aria-hidden>
                        {KIND_ICON[a.kind]}
                      </span>
                      <span className="tx-main">
                        <span className="tx-title">{a.name}</span>
                        <span className="tx-meta small muted">
                          {ACCOUNT_KIND_LABELS[a.kind]}
                          {(inflow > 0 || outflow > 0) && (
                            <span>
                              · this month <span className="pos">+{formatMoney(inflow, { cents: false })}</span> / −
                              {formatMoney(outflow, { cents: false })}
                            </span>
                          )}
                          {a.balanceAsOf === undefined && <span className="chip">Set balance</span>}
                        </span>
                      </span>
                      <span className="num" style={{ fontWeight: 700 }}>
                        {isLiability(a) ? <span className={money < 0 ? 'neg' : ''}>{formatMoney(Math.abs(money))} owed</span> : formatMoney(money)}
                      </span>
                    </button>
                  )
                })}
              </div>
            )
          })
        )}
      </Card>

      <ForecastCard />

      <Card title="Scheduled transfers">
        {transfers.length + goalTransfers.length === 0 ? (
          <EmptyState title="No scheduled transfers">E.g. sweep pay into the offset each fortnight, or invest monthly into a managed fund.</EmptyState>
        ) : (
          <>
            {transfers.map((t) => {
              const next = nextOccurrence(t.schedule, today)
              return (
                <button key={t.id} className="plan-row" onClick={() => setEditingTransfer(t)}>
                  <span className="tx-icon" aria-hidden>
                    ↔️
                  </span>
                  <span className="tx-main">
                    <span className="tx-title">{t.name}</span>
                    <span className="tx-meta small muted">
                      {accName(t.fromAccountId)} → {accName(t.toAccountId)} · {FREQUENCY_LABELS[t.schedule.frequency]}
                      {next && (!t.schedule.endDate || next <= t.schedule.endDate) && ` · next ${formatDate(next)}`}
                    </span>
                  </span>
                  <span className="num">{formatMoney(t.amount)}</span>
                </button>
              )
            })}
            {goalTransfers.map((a) => {
              const goal = household.buckets.find((x) => x.id === a.bucketId)
              return (
                <button key={a.id} className="plan-row" onClick={() => setEditingAlloc(a)}>
                  <span className="tx-icon" aria-hidden>
                    {bucketIcon(goal)}
                  </span>
                  <span className="tx-main">
                    <span className="tx-title">Savings → {goal?.name}</span>
                    <span className="tx-meta small muted">
                      {accName(a.accountId)} → {accName(goal?.accountId)} · {FREQUENCY_LABELS[a.schedule.frequency]}
                    </span>
                  </span>
                  <span className="num">{formatMoney(a.amount)}</span>
                </button>
              )
            })}
          </>
        )}
      </Card>

      {open && <AccountDetail account={open} onClose={() => setOpen(null)} />}
      {adding && <AccountForm onClose={() => setAdding(false)} />}
      {editingTransfer && <TransferForm existing={editingTransfer === 'new' ? undefined : editingTransfer} onClose={() => setEditingTransfer(null)} />}
      {editingAlloc && <AllocationForm existing={editingAlloc} onClose={() => setEditingAlloc(null)} />}
    </>
  )
}
