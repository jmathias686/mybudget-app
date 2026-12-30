import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { JOINT_COLOUR } from '../domain/defaults'
import { monthLabel } from '../domain/dates'
import { formatMoney, formatMoneyShort, formatPct } from '../domain/money'
import { yearlyBreakdown, type SimResult } from '../domain/mortgage'
import { JOINT_KEY, plannedSpendOf, type FyMonthRow } from '../domain/projections'
import type { Person, YearMonth } from '../domain/schema'
import { EmptyState } from './ui'

const C = { income: '#22c55e', spend: '#ef4444', savings: '#6366f1', net: '#0ea5e9' }
const axis = { stroke: 'var(--muted)', fontSize: 12 }
const tooltipStyle = {
  contentStyle: { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)' },
  formatter: (value: unknown) => (value === null || value === undefined ? '–' : formatMoney(Number(value))),
}

/** Planned (lines) vs actual (bars) income and spending per FY month. Future months show plan only. */
export function ProjectedVsActualChart({ rows, currentMonth }: { rows: FyMonthRow[]; currentMonth: YearMonth }) {
  const data = rows.map((r) => {
    const past = r.month <= currentMonth
    return {
      label: monthLabel(r.month),
      'Planned income': r.plan.income,
      'Planned spend': plannedSpendOf(r.plan),
      'Actual income': past ? r.actual.income : null,
      'Actual spend': past ? r.actual.expenses : null,
    }
  })
  return (
    <div className="chart-box" role="img" aria-label="Projected versus actual income and spending by month">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} />
          <YAxis tickFormatter={formatMoneyShort} tick={axis} width={56} />
          <Tooltip {...tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="Actual income" fill={C.income} radius={[4, 4, 0, 0]} />
          <Bar dataKey="Actual spend" fill={C.spend} radius={[4, 4, 0, 0]} />
          <Line type="monotone" dataKey="Planned income" stroke={C.income} strokeDasharray="6 4" dot={false} strokeWidth={2} />
          <Line type="monotone" dataKey="Planned spend" stroke={C.spend} strokeDasharray="6 4" dot={false} strokeWidth={2} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

export interface Slice {
  name: string
  value: number
  colour: string
}

/** Donut with a legend listing amount and share. */
export function DonutChart({ data, label }: { data: Slice[]; label: string }) {
  const slices = data.filter((d) => d.value > 0).sort((a, b) => b.value - a.value)
  const total = slices.reduce((s, d) => s + d.value, 0)
  if (total === 0) return <EmptyState title="Nothing to show yet" />
  return (
    <div className="grid grid-2" style={{ alignItems: 'center', gap: 8 }}>
      <div className="chart-box" style={{ height: 240 }} role="img" aria-label={label}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={slices} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="92%" paddingAngle={1} stroke="none">
              {slices.map((s) => (
                <Cell key={s.name} fill={s.colour} />
              ))}
            </Pie>
            <Tooltip {...tooltipStyle} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <div className="legend-list">
        <ul>
          {slices.map((s) => (
            <li key={s.name}>
              <span className="dot" style={{ background: s.colour }} />
              <span style={{ flex: 1 }}>{s.name}</span>
              <span className="muted small">{formatPct(s.value / total)}</span>
              <span className="num" style={{ minWidth: 90 }}>
                {formatMoney(s.value, { cents: false })}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/** Cumulative savings: planned vs actual contributions, plus actual net cash flow. */
export function SavingsTrajectoryChart({ rows, currentMonth }: { rows: FyMonthRow[]; currentMonth: YearMonth }) {
  const data = rows.map((r, i) => {
    const upTo = rows.slice(0, i + 1)
    const pastRows = upTo.filter((x) => x.month <= currentMonth)
    const past = r.month <= currentMonth
    return {
      label: monthLabel(r.month),
      'Planned savings': upTo.reduce((s, x) => s + x.plan.savings, 0),
      'Actual savings': past ? pastRows.reduce((s, x) => s + x.actual.savings, 0) : null,
      'Actual net cash flow': past ? pastRows.reduce((s, x) => s + x.actual.income - x.actual.expenses, 0) : null,
    }
  })
  return (
    <div className="chart-box" role="img" aria-label="Cumulative savings, planned versus actual">
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} />
          <YAxis tickFormatter={formatMoneyShort} tick={axis} width={56} />
          <Tooltip {...tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Area type="monotone" dataKey="Planned savings" stroke={C.savings} fill={C.savings} fillOpacity={0.08} strokeDasharray="6 4" />
          <Area type="monotone" dataKey="Actual savings" stroke={C.savings} fill={C.savings} fillOpacity={0.3} />
          <Area type="monotone" dataKey="Actual net cash flow" stroke={C.net} fill={C.net} fillOpacity={0.1} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Actual spending per month split by owner (each person's personal costs + joint). */
export function WhoPaysChart({ rows, people, currentMonth }: { rows: FyMonthRow[]; people: Person[]; currentMonth: YearMonth }) {
  const data = rows
    .filter((r) => r.month <= currentMonth)
    .map((r) => ({
      label: monthLabel(r.month),
      ...Object.fromEntries(people.map((p) => [p.name, r.actual.expensesByOwner[p.id] ?? 0])),
      Joint: r.actual.expensesByOwner[JOINT_KEY] ?? 0,
    }))
  if (data.length === 0) return <EmptyState title="No actuals yet this FY" />
  return (
    <div className="chart-box" role="img" aria-label="Spending by person and joint per month">
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} />
          <YAxis tickFormatter={formatMoneyShort} tick={axis} width={56} />
          <Tooltip {...tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {people.map((p) => (
            <Bar key={p.id} dataKey={p.name} stackId="a" fill={p.colour} />
          ))}
          <Bar dataKey="Joint" stackId="a" fill={JOINT_COLOUR} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Loan balance by year with and without the offset, plus the offset balance. */
export function MortgageProjectionChart({ withOffset, withoutOffset, periodsPerYear, startYear }: {
  withOffset: SimResult
  withoutOffset: SimResult
  periodsPerYear: number
  startYear: number
}) {
  const a = yearlyBreakdown(withOffset, periodsPerYear)
  const b = yearlyBreakdown(withoutOffset, periodsPerYear)
  const data = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => ({
    label: String(startYear + i + 1),
    'Balance with offset': a[i]?.balance ?? 0,
    'Balance without offset': b[i]?.balance ?? 0,
    Offset: a[i]?.offset ?? null,
  }))
  return (
    <div className="chart-box" role="img" aria-label="Projected loan balance with and without offset">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} minTickGap={16} />
          <YAxis tickFormatter={formatMoneyShort} tick={axis} width={60} />
          <Tooltip {...tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Area type="monotone" dataKey="Offset" stroke="#10b981" fill="#10b981" fillOpacity={0.15} />
          <Line type="monotone" dataKey="Balance without offset" stroke="#94a3b8" strokeDasharray="6 4" dot={false} strokeWidth={2} />
          <Line type="monotone" dataKey="Balance with offset" stroke="#6366f1" dot={false} strokeWidth={2.5} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Interest vs principal paid each year. */
export function InterestPrincipalChart({ sim, periodsPerYear, startYear }: { sim: SimResult; periodsPerYear: number; startYear: number }) {
  const data = yearlyBreakdown(sim, periodsPerYear)
    .slice(0, 30)
    .map((y) => ({ label: String(startYear + y.year), Interest: y.interest, Principal: y.principal }))
  return (
    <div className="chart-box" role="img" aria-label="Interest and principal paid per year">
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} minTickGap={16} />
          <YAxis tickFormatter={formatMoneyShort} tick={axis} width={56} />
          <Tooltip {...tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="Principal" stackId="a" fill="#6366f1" />
          <Bar dataKey="Interest" stackId="a" fill="#f97316" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
