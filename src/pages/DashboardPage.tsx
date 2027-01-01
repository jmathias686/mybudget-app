import { useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { DonutChart, ProjectedVsActualChart, SavingsTrajectoryChart, WhoPaysChart, type Slice } from '../components/charts'
import { AccountsWidget, SavingsWidget } from '../components/AccountsWidget'
import { BudgetsWidget, SpendingMoneyStat } from '../components/Budgets'
import { DataHealthNotice } from '../components/DataHealth'
import { ForecastWarnings } from '../components/Forecast'
import { LoanRepaymentCheck } from '../components/LoanRepaymentCheck'
import { MortgageWidget } from '../components/MortgageWidget'
import { OccurrenceDialog } from '../components/OccurrenceDialog'
import { PlanRollover } from '../components/PlanRollover'
import { Card, EmptyState, Money, PersonChip, Segmented, Stat } from '../components/ui'
import { jointBalances, settleUp } from '../domain/balances'
import { addDays, formatDate, monthLabel, monthOf } from '../domain/dates'
import { GROUP_COLOURS, JOINT_COLOUR } from '../domain/defaults'
import { formatMoney, formatPct } from '../domain/money'
import {
  fySeries,
  housingRatioOf,
  netOf,
  plannedSpendOf,
  savingsRateOf,
  totalFigures,
  type MonthFigures,
} from '../domain/projections'
import type { ScheduledEntry } from '../domain/scheduled'
import { scopedAmount } from '../domain/splits'
import { useBudget } from '../state/budget'
import { loadPrefs, savePrefs, type DashboardLayout } from '../state/prefs'
import { DashboardCustomise } from '../components/DashboardCustomise'
import { DEFAULT_ORDER, normaliseOrder, WIDE, WIDGET_TITLES, type WidgetId } from '../components/dashboardWidgets'

function variance(actual: number, plan: number) {
  if (plan === 0) return null
  const v = actual / plan - 1
  return (
    <span className={v > 0.05 ? 'neg' : v < -0.05 ? 'pos' : ''}>
      {v >= 0 ? '▲' : '▼'} {formatPct(Math.abs(v))} vs plan
    </span>
  )
}

export function DashboardPage() {
  const b = useBudget()
  const { household, fy, scope, ctx, months, today } = b
  const { plan, actuals } = b.filtered
  const currentMonth = monthOf(today)
  const rows = useMemo(() => fySeries(plan, actuals, household, fy, scope, ctx), [plan, actuals, household, fy, scope, ctx])
  const [occurrence, setOccurrence] = useState<ScheduledEntry | null>(null)
  const lastActualMonth = months.includes(currentMonth) ? currentMonth : currentMonth > months[11] ? months[11] : months[0]
  const [month, setMonth] = useState(lastActualMonth)
  const [period, setPeriod] = useState<'month' | 'ytd'>('month')
  const [breakdown, setBreakdown] = useState<'group' | 'category'>('group')
  const navigate = useNavigate()
  const [customising, setCustomising] = useState(false)
  const [layout, setLayout] = useState<DashboardLayout>(() => loadPrefs().dashboard ?? { order: [...DEFAULT_ORDER], hidden: [] })
  // Drill-down: open Transactions for the month shown (or the whole year) with recurring items included.
  const drillTo = (extra: Record<string, string>, whole = false) =>
    `/transactions?${new URLSearchParams({ ...(whole ? { month: 'all' } : { month }), recurring: '1', ...extra })}`

  const row = rows.find((r) => r.month === month) ?? rows[0]
  const ytd = rows.filter((r) => r.month <= lastActualMonth)
  const ytdActual = totalFigures(ytd.map((r) => r.actual))
  const fyPlan = totalFigures(rows.map((r) => r.plan))

  const balances = jointBalances(b.allActuals, b.allSettlements, ctx)
  const [owed] = settleUp(balances)
  const person = (id: string) => household.people.find((p) => p.id === id)

  const spendFigures: MonthFigures = period === 'month' ? row.actual : ytdActual
  const spendSlices: Slice[] =
    breakdown === 'group'
      ? Object.entries(spendFigures.expensesByGroup).map(([name, value]) => ({ id: name, name, value, colour: GROUP_COLOURS[name] ?? '#94a3b8' }))
      : Object.entries(spendFigures.expensesByCategory).map(([id, value]) => {
          const cat = household.categories.find((c) => c.id === id)
          return { id: cat ? id : undefined, name: cat?.name ?? 'Uncategorised', value, colour: cat?.colour ?? '#94a3b8' }
        })

  const allocationSlices: Slice[] = [
    ...Object.entries(fyPlan.expensesByGroup).map(([name, value]) => ({
      name: `Expenses · ${name}`,
      value,
      colour: GROUP_COLOURS[name] ?? '#94a3b8',
    })),
    ...Object.entries(fyPlan.byBucket).map(([id, value]) => {
      const bucket = household.buckets.find((x) => x.id === id)
      return { name: bucket?.name ?? 'Bucket', value, colour: bucket?.colour ?? '#94a3b8' }
    }),
    { name: 'Not yet planned', value: Math.max(0, netOf(fyPlan) - fyPlan.savings - fyPlan.spending), colour: '#cbd5e1' },
  ]

  const horizon = addDays(today, 14)
  const upcoming = b.filtered.scheduled
    .filter((e) => !e.skipped && e.date >= today && e.date <= horizon)
    .map((e) => ({ e, amount: scopedAmount(e.amount, e.tx.ownership, scope, ctx) }))
    .filter((u) => u.amount !== 0)
    .slice(0, 12)

  const a = row.actual
  const p = row.plan

  const widgets: Record<WidgetId, ReactNode> = {
    accounts: <AccountsWidget />,
    savings: <SavingsWidget rows={rows} />,
    budgets: <BudgetsWidget />,
    mortgage: <MortgageWidget />,
    projected: (
      <Card title="Projected vs actual" actions={<span className="muted small">Bars = actual · tick = plan · faded = upcoming</span>}>
        <ProjectedVsActualChart rows={rows} currentMonth={lastActualMonth} />
      </Card>
    ),
    spending: (
      <Card
        title="Where the money goes"
        actions={
          <>
            <Segmented
              label="Period"
              value={period}
              onChange={setPeriod}
              options={[
                { value: 'month', label: monthLabel(month) },
                { value: 'ytd', label: 'FY to date' },
              ]}
            />
            <Segmented
              label="Breakdown"
              value={breakdown}
              onChange={setBreakdown}
              options={[
                { value: 'group', label: 'Groups' },
                { value: 'category', label: 'Categories' },
              ]}
            />
          </>
        }
      >
        <DonutChart
          data={spendSlices}
          label="Spending by category"
          onSelect={(s) => navigate(drillTo({ type: 'expense', [breakdown === 'group' ? 'group' : 'category']: s.id! }, period === 'ytd'))}
        />
      </Card>
    ),
    planned: (
      <Card title="Planned use of income (FY)">
        <DonutChart data={allocationSlices} label="Planned allocation of income for the financial year" />
      </Card>
    ),
    trajectory: (
      <Card title="Savings trajectory">
        <SavingsTrajectoryChart rows={rows} currentMonth={lastActualMonth} />
      </Card>
    ),
    whopays: (
      <Card title="Who pays" actions={<span className="chip"><span className="dot" style={{ background: JOINT_COLOUR }} />Joint</span>}>
        <WhoPaysChart rows={rows} people={household.people} currentMonth={lastActualMonth} />
      </Card>
    ),
    upcoming: (
      <Card title="Next 14 days" actions={<Link to="/recurring">All recurring →</Link>}>
        {upcoming.length === 0 ? (
          <EmptyState title="Nothing scheduled" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {upcoming.map(({ e, amount }) => (
                  <tr key={e.key} className="clickable" onClick={() => setOccurrence(e)}>
                    <td className="muted" style={{ width: 120 }}>
                      {formatDate(e.date)}
                    </td>
                    <td>🔁 {e.tx.description}</td>
                    <td className={`num ${e.tx.type === 'income' ? 'pos' : ''}`}>
                      {e.tx.type === 'income' ? '+' : '−'}
                      {formatMoney(amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    ),
  }
  const order = normaliseOrder(layout.order)

  return (
    <>
      <div className="page-header">
        <h1>Dashboard</h1>
        <div className="row">
          <button className="btn btn-sm" onClick={() => setCustomising((v) => !v)}>
            ⚙ Customise
          </button>
          <select className="input" style={{ width: 'auto' }} aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m, 'long')}
            </option>
          ))}
        </select>
        </div>
      </div>

      <PlanRollover />

      <LoanRepaymentCheck />
      <DataHealthNotice />
      <ForecastWarnings />
      <div className="grid grid-kpi">
        <SpendingMoneyStat />
        <Stat label="Income" to={drillTo({ type: 'income' })} value={<Money cents={a.income} />} sub={<>Plan {formatMoney(p.income, { cents: false })}</>} />
        <Stat
          label="Spent"
          to={drillTo({ type: 'expense' })}
          value={<Money cents={a.expenses} />}
          sub={
            <>
              Plan {formatMoney(plannedSpendOf(p), { cents: false })} · {variance(a.expenses, plannedSpendOf(p))}
            </>
          }
        />
        <Stat label="Saved" to={drillTo({ type: 'savings' })} value={<Money cents={a.savings} />} sub={<>Plan {formatMoney(p.savings, { cents: false })}</>} />
        <Stat
          label="Savings rate"
          value={formatPct(savingsRateOf(a))}
          sub={<>Income kept after spending · plan {formatPct(savingsRateOf(p))}</>}
        />
        <Stat
          label="Housing cost"
          value={formatPct(housingRatioOf(a))}
          sub={
            <span className={(housingRatioOf(a) ?? 0) * 100 > household.settings.housingTargetPct ? 'neg' : ''}>
              of net income · target ≤ {household.settings.housingTargetPct}%
            </span>
          }
        />
        {b.splitsOn && (
        <Stat
          label="Joint balance"
          value={owed ? <Money cents={owed.amount} /> : 'Settled'}
          sub={
            owed ? (
              <span className="row" style={{ gap: 4 }}>
                <PersonChip person={person(owed.from)} /> owes <PersonChip person={person(owed.to)} />
              </span>
            ) : (
              'Nobody owes anything'
            )
          }
        />
        )}
      </div>

      {customising && (
        <DashboardCustomise
          layout={layout}
          titles={WIDGET_TITLES}
          onChange={(l) => {
            setLayout(l)
            savePrefs({ dashboard: l })
          }}
          onClose={() => setCustomising(false)}
        />
      )}
      <div className="grid grid-2">
        {order
          .filter((id) => !layout.hidden.includes(id))
          .map((id) => (
            <div key={id} className={WIDE.has(id) ? 'dash-wide' : 'dash-half'}>
              {widgets[id]}
            </div>
          ))}
      </div>
      {occurrence && <OccurrenceDialog entry={occurrence} onClose={() => setOccurrence(null)} />}
    </>
  )
}
