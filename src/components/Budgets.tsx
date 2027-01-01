import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { addMonthsYM, monthLabel, monthOf } from '../domain/dates'
import { filtersWhat } from '../domain/filters'
import { budgetStatuses, safeToSpend } from '../domain/insights'
import { spendingMoney } from '../domain/moneyPlan'
import { formatMoney, parseMoney } from '../domain/money'
import { actualMonth } from '../domain/projections'
import { useBudget } from '../state/budget'
import { categoryIcon } from './icons'
import { MoneyInput } from './inputs'
import { Alert, Card, EmptyState, Money, Progress, Stat } from './ui'

const STATUS_COLOUR = { ok: 'var(--success)', warn: 'var(--warning)', over: 'var(--danger)' }

function useBudgetStatuses() {
  const b = useBudget()
  const month = monthOf(b.today)
  return useMemo(
    () =>
      b.months.includes(month)
        ? budgetStatuses(b.filtered.plan.categoryBudgets ?? {}, b.filtered.transactions, b.filtered.scheduled, month, b.today)
        : [],
    [b.filtered, month, b.today, b.months],
  )
}

/** Dashboard: category budgets for this month with pace-based warnings. */
export function BudgetsWidget() {
  const b = useBudget()
  const statuses = useBudgetStatuses()
  const category = (id: string) => b.household.categories.find((c) => c.id === id)
  const alerts = statuses.filter((s) => s.status !== 'ok')
  return (
    <Card title={`Budgets – ${monthLabel(monthOf(b.today))}`} actions={<Link to="/plan">Edit →</Link>}>
      {statuses.length === 0 ? (
        <EmptyState title="No category budgets yet">Set monthly limits for things like groceries or eating out on the Plan page.</EmptyState>
      ) : (
        <div className="stack" style={{ gap: 6 }}>
          {alerts.length > 0 && (
            <Alert kind={alerts.some((a) => a.status === 'over') ? 'error' : 'warn'}>
              {alerts
                .map((a) => `${category(a.categoryId)?.name ?? 'Category'} ${a.status === 'over' ? 'is over budget' : 'is on track to go over'}`)
                .join(' · ')}
            </Alert>
          )}
          {statuses.map((s) => (
            <div key={s.categoryId} className="budget-row">
              <Link
                className="small stat-link"
                to={`/transactions?${new URLSearchParams({ month: monthOf(b.today), recurring: '1', type: 'expense', category: s.categoryId })}`}
              >
                {categoryIcon(category(s.categoryId))} {category(s.categoryId)?.name ?? s.categoryId}
              </Link>
              <span className="num small">
                <strong className={s.status === 'over' ? 'neg' : ''}>{formatMoney(s.spent, { cents: false })}</strong> /{' '}
                {formatMoney(s.budget, { cents: false })}
                {s.status === 'warn' && <span className="muted"> · heading for {formatMoney(s.projected, { cents: false })}</span>}
              </span>
              <Progress value={s.pct} colour={STATUS_COLOUR[s.status]} />
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

/** Plan page: monthly limit per expense category, with the recent average as a guide. */
export function CategoryBudgetsEditor() {
  const b = useBudget()
  const { household, plan, today, actuals, scope, ctx } = b
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(plan.categoryBudgets ?? {}).map(([k, v]) => [k, (v / 100).toFixed(0)])),
  )
  const [saved, setSaved] = useState(false)
  const cats = household.categories.filter((c) => c.kind === 'expense' && !c.archived)
  const groups = [...new Set(cats.map((c) => c.group))]
  const avg = useMemo(() => {
    const months = [1, 2, 3].map((i) => addMonthsYM(monthOf(today), -i))
    const totals: Record<string, number> = {}
    for (const m of months) for (const [c, v] of Object.entries(actualMonth(actuals, household, m, scope, ctx).expensesByCategory)) totals[c] = (totals[c] ?? 0) + v
    return Object.fromEntries(Object.entries(totals).map(([c, v]) => [c, Math.round(v / 3)]))
  }, [actuals, household, today, scope, ctx])

  const save = async () => {
    const budgets: Record<string, number> = {}
    for (const [k, v] of Object.entries(values)) {
      const c = v.trim() ? parseMoney(v) : 0
      if (c && c > 0) budgets[k] = c
    }
    setSaved(await b.saveCategoryBudgets(budgets))
  }

  return (
    <Card
      title="Category budgets"
      actions={
        <button className="btn btn-sm btn-primary" disabled={b.saving} onClick={save}>
          Save budgets
        </button>
      }
    >
      <p className="small muted" style={{ marginTop: 0 }}>
        Monthly limits (whole dollars). Leave blank for no limit. The grey figure is your average over the last 3 months.
      </p>
      {saved && <Alert kind="info">Budgets saved.</Alert>}
      {groups.map((g) => (
        <div key={g}>
          <div className="tx-day">{g}</div>
          <div className="budget-grid">
            {cats
              .filter((c) => c.group === g)
              .map((c) => (
                <label key={c.id} className="budget-input">
                  <span className="small">
                    {categoryIcon(c)} {c.name}
                    {avg[c.id] ? <span className="muted"> · avg {formatMoney(avg[c.id], { cents: false })}</span> : null}
                  </span>
                  <MoneyInput
                    value={values[c.id] ?? ''}
                    onChange={(v) => {
                      setSaved(false)
                      setValues({ ...values, [c.id]: v })
                    }}
                    ariaLabel={`Monthly budget for ${c.name}`}
                  />
                </label>
              ))}
          </div>
        </div>
      ))}
    </Card>
  )
}

/** Dashboard KPI: spending money left this month (each person's and the shared pot); falls back to income minus everything. */
export function SpendingMoneyStat() {
  const b = useBudget()
  const pots = useMemo(
    () => spendingMoney(b.filtered.plan, b.household, b.filtered.transactions, b.today, b.scope, b.ctx).filter((p) => p.planned > 0),
    [b.filtered, b.household, b.today, b.scope, b.ctx],
  )
  if (!b.months.includes(monthOf(b.today)) || filtersWhat(b.filters)) return null
  if (pots.length === 0) return <LeftToSpendStat />
  const left = pots.reduce((s, p) => s + p.left, 0)
  const name = (owner: string) => (owner === 'shared' ? 'Shared' : (b.household.people.find((p) => p.id === owner)?.name ?? '?'))
  return (
    <Stat
      label="Spending money left"
      value={<Money cents={left} tone />}
      sub={
        <>
          {pots.map((p) => `${name(p.owner)} ${formatMoney(p.left, { cents: false })}`).join(' · ')}
          {left > 0 && ` · ≈ ${formatMoney(pots.reduce((s, p) => s + p.perDay, 0), { cents: false })}/day`}
        </>
      }
    />
  )
}

/** Fallback when no spending money is planned: income this month minus bills, savings and spending so far. */
function LeftToSpendStat() {
  const b = useBudget()
  const s = useMemo(
    () => safeToSpend(b.filtered.transactions, b.filtered.scheduled, b.household, b.today, b.scope, b.ctx),
    [b.filtered, b.household, b.today, b.scope, b.ctx],
  )
  if (!b.months.includes(s.month)) return null
  return (
    <Stat
      label="Left to spend this month"
      value={<Money cents={s.safe} tone />}
      sub={
        s.safe > 0 ? (
          <>
            ≈ {formatMoney(s.perDay, { cents: false })}/day for {s.daysLeft} days · after {formatMoney(s.billsDue, { cents: false })} bills still due
          </>
        ) : s.safe < 0 ? (
          'Bills, savings and spending are more than this month’s income'
        ) : (
          'Nothing left to spend this month'
        )
      }
    />
  )
}
