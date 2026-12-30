import { useMemo, useState } from 'react'
import { DonutChart, ProjectedVsActualChart, SavingsTrajectoryChart, WhoPaysChart, type Slice } from '../components/charts'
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
import { occurrences } from '../domain/recurrence'
import { scopedAmount } from '../domain/splits'
import { useBudget } from '../state/budget'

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
  const { household, plan, ledgers, fy, scope, ctx, months, today } = b
  const currentMonth = monthOf(today)
  const rows = useMemo(() => fySeries(plan, ledgers, household, fy, scope, ctx), [plan, ledgers, household, fy, scope, ctx])
  const lastActualMonth = months.includes(currentMonth) ? currentMonth : currentMonth > months[11] ? months[11] : months[0]
  const [month, setMonth] = useState(lastActualMonth)
  const [period, setPeriod] = useState<'month' | 'ytd'>('month')
  const [breakdown, setBreakdown] = useState<'group' | 'category'>('group')

  const row = rows.find((r) => r.month === month) ?? rows[0]
  const ytd = rows.filter((r) => r.month <= lastActualMonth)
  const ytdActual = totalFigures(ytd.map((r) => r.actual))
  const fyPlan = totalFigures(rows.map((r) => r.plan))

  const balances = jointBalances(b.transactions, b.settlements, ctx)
  const [owed] = settleUp(balances)
  const person = (id: string) => household.people.find((p) => p.id === id)

  const spendFigures: MonthFigures = period === 'month' ? row.actual : ytdActual
  const spendSlices: Slice[] =
    breakdown === 'group'
      ? Object.entries(spendFigures.expensesByGroup).map(([name, value]) => ({ name, value, colour: GROUP_COLOURS[name] ?? '#94a3b8' }))
      : Object.entries(spendFigures.expensesByCategory).map(([id, value]) => {
          const cat = household.categories.find((c) => c.id === id)
          return { name: cat?.name ?? 'Uncategorised', value, colour: cat?.colour ?? '#94a3b8' }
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
    { name: 'Unallocated', value: Math.max(0, netOf(fyPlan) - fyPlan.savings - fyPlan.spending), colour: '#cbd5e1' },
  ]

  const horizon = addDays(today, 14)
  const upcoming = [
    ...plan.incomes.flatMap((i) =>
      occurrences(i.schedule, today, horizon).map((date) => ({
        date,
        name: `${i.name} – ${person(i.personId)?.name ?? ''}`,
        amount: scopedAmount(i.netAmount, { type: 'personal', personId: i.personId }, scope, ctx),
        income: true,
      })),
    ),
    ...plan.recurring.flatMap((r) =>
      occurrences(r.schedule, today, horizon).map((date) => ({
        date,
        name: r.name,
        amount: scopedAmount(r.amount, r.ownership, scope, ctx),
        income: false,
      })),
    ),
  ]
    .filter((u) => u.amount !== 0)
    .sort((x, y) => x.date.localeCompare(y.date))
    .slice(0, 12)

  const a = row.actual
  const p = row.plan
  const isEmptyPlan = plan.incomes.length === 0 && plan.recurring.length === 0

  return (
    <>
      <div className="page-header">
        <h1>Dashboard</h1>
        <select className="input" style={{ width: 'auto' }} aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m, 'long')}
            </option>
          ))}
        </select>
      </div>

      {isEmptyPlan && (
        <Card>
          <EmptyState title="Your plan for this financial year is empty">
            Add incomes (pay cycles) and recurring expenses on the <a href="#/plan">Plan</a> page to see projections.
          </EmptyState>
        </Card>
      )}

      <div className="grid grid-kpi">
        <Stat label="Income" value={<Money cents={a.income} />} sub={<>Plan {formatMoney(p.income, { cents: false })}</>} />
        <Stat
          label="Spent"
          value={<Money cents={a.expenses} />}
          sub={
            <>
              Plan {formatMoney(plannedSpendOf(p), { cents: false })} · {variance(a.expenses, plannedSpendOf(p))}
            </>
          }
        />
        <Stat label="Saved" value={<Money cents={a.savings} />} sub={<>Plan {formatMoney(p.savings, { cents: false })}</>} />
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
        <Stat
          label={`Joint balance ${monthLabel(months[0], 'short-year')}–now`}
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
      </div>

      <Card title="Projected vs actual" actions={<span className="muted small">Bars = actual · dashed = plan</span>}>
        <ProjectedVsActualChart rows={rows} currentMonth={lastActualMonth} />
      </Card>

      <div className="grid grid-2">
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
          <DonutChart data={spendSlices} label="Spending by category" />
        </Card>
        <Card title="Planned use of income (FY)">
          <DonutChart data={allocationSlices} label="Planned allocation of income for the financial year" />
        </Card>
      </div>

      <div className="grid grid-2">
        <Card title="Savings trajectory">
          <SavingsTrajectoryChart rows={rows} currentMonth={lastActualMonth} />
        </Card>
        <Card title="Who pays" actions={<span className="chip"><span className="dot" style={{ background: JOINT_COLOUR }} />Joint</span>}>
          <WhoPaysChart rows={rows} people={household.people} currentMonth={lastActualMonth} />
        </Card>
      </div>

      <Card title="Next 14 days">
        {upcoming.length === 0 ? (
          <EmptyState title="Nothing scheduled" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {upcoming.map((u, i) => (
                  <tr key={i}>
                    <td className="muted" style={{ width: 120 }}>
                      {formatDate(u.date)}
                    </td>
                    <td>{u.name}</td>
                    <td className={`num ${u.income ? 'pos' : ''}`}>
                      {u.income ? '+' : '−'}
                      {formatMoney(u.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  )
}
