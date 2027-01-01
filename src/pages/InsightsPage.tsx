import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { NetWorthChart, SavingsRateChart, SpendingTrendChart } from '../components/charts'
import { categoryIcon } from '../components/icons'
import { Card, EmptyState, Money, Progress, Stat } from '../components/ui'
import { createPlan, GROUP_COLOURS } from '../domain/defaults'
import { fyLabel, monthLabel, monthOf } from '../domain/dates'
import { filterPlan } from '../domain/filters'
import { compareMonths, projectEofy } from '../domain/insights'
import { formatMoney, formatPct } from '../domain/money'
import { netWorthOf, netWorthSeries, takeSnapshot } from '../domain/networth'
import { fySeries } from '../domain/projections'
import { useBudget } from '../state/budget'

function delta(current: number, base: number) {
  if (base === 0) return current === 0 ? '–' : 'new'
  const v = current / base - 1
  return (
    <span className={v > 0.1 ? 'neg' : v < -0.1 ? 'pos' : 'muted'}>
      {v >= 0 ? '▲' : '▼'} {formatPct(Math.abs(v))}
    </span>
  )
}

export function InsightsPage() {
  const b = useBudget()
  const { household, plans, fy, months, allActuals, today, scope, ctx, filters, matchesFilters } = b
  const { plan, actuals, transactions, scheduled } = b.filtered
  const narrowed = b.filtering || scope.kind !== 'household'
  const currentMonth = monthOf(today)
  const lastMonth = months.includes(currentMonth) ? currentMonth : currentMonth > months[11] ? months[11] : months[0]
  const [month, setMonth] = useState(lastMonth)

  const rows = useMemo(() => fySeries(plan, actuals, household, fy, scope, ctx), [plan, actuals, household, fy, scope, ctx])
  const prevRows = useMemo(
    () =>
      fySeries(
        filterPlan(plans[fy - 1] ?? createPlan(fy - 1), filters, household),
        allActuals.filter(matchesFilters),
        household,
        fy - 1,
        scope,
        ctx,
      ).slice(-3),
    [plans, allActuals, household, fy, scope, ctx, filters, matchesFilters],
  )
  const comparison = compareMonths(rows, month, prevRows).slice(0, 12)
  // Goal balances always include every saving, whatever the filters.
  const goalBalances = b.goalBalances
  const eofy = useMemo(
    () => projectEofy(plan, household, months, transactions, scheduled, goalBalances, today, scope, ctx),
    [plan, household, months, transactions, scheduled, goalBalances, today, scope, ctx],
  )
  const netWorth = useMemo(() => {
    const series = netWorthSeries(b.snapshots, household)
    const now = netWorthOf(takeSnapshot(household, allActuals, today, today), household, currentMonth)
    const merged = [...series.filter((p) => p.month !== currentMonth), now]
    return merged.map((p) => ({
      label: monthLabel(p.month, 'short-year'),
      Cash: p.cash,
      Investments: p.investments,
      Property: p.property,
      Debts: -(p.credit + p.mortgage),
      'Net worth': p.net,
      raw: p,
    }))
  }, [b.snapshots, household, allActuals, today, currentMonth])
  const nwNow = netWorth.at(-1)?.raw
  const nwFirst = netWorth[0]?.raw
  const category = (id: string) => household.categories.find((c) => c.id === id)

  return (
    <>
      <div className="page-header">
        <h1>Insights</h1>
        <span className="muted small">{fyLabel(fy)} · {narrowed ? 'Filtered view' : 'Household'}</span>
      </div>

      <Card title={`End of ${fyLabel(fy)} projection`} actions={<span className="muted small">Actual to date + plan for the rest</span>}>
        <div className="grid grid-kpi">
          <Stat label="Income" value={<Money cents={eofy.total.income} />} sub={`${formatMoney(eofy.toDate.income, { cents: false })} so far`} />
          <Stat
            label="Spending"
            value={<Money cents={eofy.total.expenses} />}
            sub={`${formatMoney(eofy.toDate.expenses, { cents: false })} so far · ~${formatMoney(eofy.discretionaryPerMonth, { cents: false })}/mo one-off`}
          />
          <Stat label="Saved & invested" value={<Money cents={eofy.total.savings} />} sub={`${formatMoney(eofy.toDate.savings, { cents: false })} so far`} />
          <Stat
            label="Left over"
            value={<Money cents={eofy.total.net - eofy.total.savings} tone />}
            sub={`Income − spending − savings · rate ${formatPct(eofy.total.income ? (eofy.total.income - eofy.total.expenses) / eofy.total.income : null)}`}
          />
        </div>
        {eofy.goals.length > 0 && (
          <div className="stack" style={{ marginTop: 14, gap: 8 }}>
            <div className="tx-day">Goals by 30 June</div>
            {eofy.goals.map(({ bucket, now, projected, target }) => (
              <div key={bucket.id} className="budget-row">
                <span>{bucket.name}</span>
                <span className="num small">
                  {formatMoney(now, { cents: false })} → <strong>{formatMoney(projected, { cents: false })}</strong>
                  {target ? <span className="muted"> / {formatMoney(target, { cents: false })}</span> : null}
                </span>
                {target ? <Progress value={projected / target} colour={bucket.colour} /> : null}
              </div>
            ))}
          </div>
        )}
        {eofy.categories.some((c) => c.annualBudget > 0) && (
          <div className="table-wrap" style={{ marginTop: 14 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Budgeted category</th>
                  <th className="num">So far</th>
                  <th className="num">Projected</th>
                  <th className="num">Yearly budget</th>
                </tr>
              </thead>
              <tbody>
                {eofy.categories
                  .filter((c) => c.annualBudget > 0)
                  .map((c) => (
                    <tr key={c.categoryId}>
                      <td>
                        {categoryIcon(category(c.categoryId))} {category(c.categoryId)?.name ?? c.categoryId}
                      </td>
                      <td className="num">{formatMoney(c.toDate, { cents: false })}</td>
                      <td className={`num ${c.projected > c.annualBudget ? 'neg' : ''}`}>{formatMoney(c.projected, { cents: false })}</td>
                      <td className="num">{formatMoney(c.annualBudget, { cents: false })}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid grid-2">
        <Card title="Spending by group">
          <SpendingTrendChart rows={rows} currentMonth={lastMonth} colours={GROUP_COLOURS} />
        </Card>
        <Card title="Savings rate">
          <SavingsRateChart rows={rows} currentMonth={lastMonth} />
        </Card>
      </div>

      <Card
        title="Month vs month"
        actions={
          <select className="input" style={{ width: 'auto' }} aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
            {months
              .filter((m) => m <= lastMonth)
              .map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m, 'long')}
                </option>
              ))}
          </select>
        }
      >
        {comparison.length === 0 ? (
          <EmptyState title="No spending to compare" />
        ) : (
          <div className="table-wrap">
            <table className="table trend-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="num">{monthLabel(month)}</th>
                  <th className="num">Previous</th>
                  <th className="num">vs prev</th>
                  <th className="num">3-mo avg</th>
                  <th className="num">vs avg</th>
                </tr>
              </thead>
              <tbody>
                {comparison.map((c) => (
                  <tr key={c.categoryId}>
                    <td>
                      <Link
                        className="stat-link"
                        to={`/transactions?${new URLSearchParams({ month, recurring: '1', type: 'expense', category: c.categoryId })}`}
                      >
                        {categoryIcon(category(c.categoryId))} {category(c.categoryId)?.name ?? 'Uncategorised'}
                      </Link>
                    </td>
                    <td className="num">{formatMoney(c.current, { cents: false })}</td>
                    <td className="num muted">{formatMoney(c.previous, { cents: false })}</td>
                    <td className="num">{delta(c.current, c.previous)}</td>
                    <td className="num muted">{formatMoney(c.avg3, { cents: false })}</td>
                    <td className="num">{delta(c.current, c.avg3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {month === currentMonth && <p className="small muted">This month is still in progress.</p>}
      </Card>

      <Card
        title="Net worth"
        actions={
          <button className="btn btn-sm" disabled={b.saving} onClick={() => b.recordSnapshot()}>
            Record snapshot now
          </button>
        }
      >
        {nwNow && (
          <div className="grid grid-kpi" style={{ marginBottom: 12 }}>
            <Stat label="Net worth" value={<Money cents={nwNow.net} tone />} sub={nwFirst && nwFirst !== nwNow ? <>since {netWorth[0].label}: {formatMoney(nwNow.net - nwFirst.net, { signed: true, cents: false })}</> : 'Today'} />
            <Stat label="Cash & savings" value={<Money cents={nwNow.cash} />} />
            <Stat label="Investments" value={<Money cents={nwNow.investments} />} />
            <Stat label="Property" value={<Money cents={nwNow.property} />} sub="Property value set on the loan" />
            <Stat label="Mortgage & cards" value={<Money cents={nwNow.mortgage + nwNow.credit} />} />
          </div>
        )}
        <NetWorthChart data={netWorth} />
        <p className="small muted">
          Balances are recorded automatically about once a week; history starts from the first snapshot. Keep account and loan balances up to
          date for accuracy.{narrowed && ' Net worth always covers the whole household.'}
        </p>
      </Card>
    </>
  )
}
