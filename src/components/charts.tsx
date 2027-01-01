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
  ReferenceLine,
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

/** A plan value drawn as a tick across its bar slot (and a faint bar for months not happened yet). */
function planMarker(colour: string, actualKey: string) {
  return function PlanMarker(props: { x?: number; y?: number; width?: number; height?: number; payload?: Record<string, unknown> }) {
    const { x = 0, y = 0, width = 0, height = 0, payload } = props
    if (!width || !Number.isFinite(y)) return <g />
    const future = payload?.[actualKey] === null
    return (
      <g>
        {future && <rect x={x} y={y} width={width} height={Math.max(0, height)} fill={colour} opacity={0.18} rx={4} />}
        <line x1={x - 3} x2={x + width + 3} y1={y} y2={y} stroke={colour} strokeWidth={3} strokeLinecap="round" />
      </g>
    )
  }
}

/** Actual (bars) vs plan (tick on the same bar) income and spending per FY month. Future months show the plan only. */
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
          {/* Same categories as the visible axis, so each plan tick sits exactly on its bar. */}
          <XAxis xAxisId="plan" dataKey="label" hide />
          <YAxis tickFormatter={formatMoneyShort} tick={axis} width={56} />
          <Tooltip {...tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="Actual income" fill={C.income} radius={[4, 4, 0, 0]} />
          <Bar dataKey="Actual spend" fill={C.spend} radius={[4, 4, 0, 0]} />
          <Bar xAxisId="plan" dataKey="Planned income" fill={C.income} legendType="plainline" shape={planMarker(C.income, 'Actual income')} isAnimationActive={false} />
          <Bar xAxisId="plan" dataKey="Planned spend" fill={C.spend} legendType="plainline" shape={planMarker(C.spend, 'Actual spend')} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

export interface Slice {
  name: string
  value: number
  colour: string
  /** For drill-down (category id or group name). */
  id?: string
}

/** Donut with a legend listing amount and share. */
export function DonutChart({ data, label, onSelect }: { data: Slice[]; label: string; onSelect?: (slice: Slice) => void }) {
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
                <Cell key={s.name} fill={s.colour} cursor={onSelect && s.id ? 'pointer' : undefined} onClick={() => s.id && onSelect?.(s)} />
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
              {onSelect && s.id ? (
                <button type="button" className="link-button" style={{ flex: 1 }} onClick={() => onSelect(s)} title="See these transactions">
                  {s.name}
                </button>
              ) : (
                <span style={{ flex: 1 }}>{s.name}</span>
              )}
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
export function MortgageProjectionChart({ withOffset, withoutOffset }: { withOffset: SimResult; withoutOffset: SimResult }) {
  const a = yearlyBreakdown(withOffset)
  const b = yearlyBreakdown(withoutOffset)
  const data = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => ({
    label: String((b[i] ?? a[i]).year),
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
export function InterestPrincipalChart({ sim }: { sim: SimResult }) {
  const data = yearlyBreakdown(sim)
    .slice(0, 30)
    .map((y) => ({ label: String(y.year), Interest: y.interest, Principal: y.principal }))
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

/** Spending per month stacked by category group, actual to date. */
export function SpendingTrendChart({ rows, currentMonth, colours }: { rows: FyMonthRow[]; currentMonth: YearMonth; colours: Record<string, string> }) {
  const past = rows.filter((r) => r.month <= currentMonth)
  const groups = [...new Set(past.flatMap((r) => Object.keys(r.actual.expensesByGroup)))]
  const data = past.map((r) => ({ label: monthLabel(r.month), ...Object.fromEntries(groups.map((g) => [g, r.actual.expensesByGroup[g] ?? 0])) }))
  if (data.length === 0) return <EmptyState title="No spending yet this FY" />
  return (
    <div className="chart-box" role="img" aria-label="Spending by category group per month">
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} />
          <YAxis tickFormatter={formatMoneyShort} tick={axis} width={56} />
          <Tooltip {...tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {groups.map((g, i) => (
            <Bar key={g} dataKey={g} stackId="a" fill={colours[g] ?? '#94a3b8'} radius={i === groups.length - 1 ? [4, 4, 0, 0] : undefined} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Savings rate (share of income not spent) per month: actual vs plan. */
export function SavingsRateChart({ rows, currentMonth }: { rows: FyMonthRow[]; currentMonth: YearMonth }) {
  const rate = (inc: number, exp: number) => (inc > 0 ? Math.round(((inc - exp) / inc) * 1000) / 10 : null)
  const data = rows.map((r) => ({
    label: monthLabel(r.month),
    Actual: r.month <= currentMonth ? rate(r.actual.income, r.actual.expenses) : null,
    Plan: rate(r.plan.income, plannedSpendOf(r.plan)),
  }))
  return (
    <div className="chart-box" role="img" aria-label="Savings rate per month">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} />
          <YAxis tickFormatter={(v: number) => `${v}%`} tick={axis} width={44} />
          <Tooltip contentStyle={tooltipStyle.contentStyle} formatter={(v: unknown) => (v === null || v === undefined ? '–' : `${v}%`)} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="Actual" fill={C.savings} radius={[4, 4, 0, 0]} />
          <Line type="monotone" dataKey="Plan" stroke={C.savings} strokeDasharray="6 4" dot={false} strokeWidth={2} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

export interface NetWorthChartPoint {
  label: string
  Cash: number
  Investments: number
  Property: number
  Debts: number
  'Net worth': number
}

export function NetWorthChart({ data }: { data: NetWorthChartPoint[] }) {
  if (data.length === 0) return <EmptyState title="No snapshots yet" />
  return (
    <div className="chart-box" role="img" aria-label="Net worth over time">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} />
          <YAxis tickFormatter={formatMoneyShort} tick={axis} width={64} />
          <Tooltip {...tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="Cash" stackId="assets" fill="#10b981" />
          <Bar dataKey="Investments" stackId="assets" fill="#8b5cf6" />
          <Bar dataKey="Property" stackId="assets" fill="#94a3b8" />
          <Bar dataKey="Debts" fill="#f97316" />
          <Line type="monotone" dataKey="Net worth" stroke="#0f172a" strokeWidth={2.5} dot />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Projected balances: total cash plus one highlighted account. */
export function ForecastChart({ data, accountName }: { data: Array<{ label: string; total: number; account?: number }>; accountName?: string }) {
  return (
    <div className="chart-box" role="img" aria-label="Projected account balances">
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis dataKey="label" tick={axis} minTickGap={24} />
          <YAxis tickFormatter={formatMoneyShort} tick={axis} width={60} />
          <Tooltip {...tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <ReferenceLine y={0} stroke="var(--danger)" strokeDasharray="4 4" />
          <Area type="monotone" dataKey="total" name="Total cash" stroke="#10b981" fill="#10b981" fillOpacity={0.15} />
          {accountName && <Area type="monotone" dataKey="account" name={accountName} stroke="#6366f1" fill="#6366f1" fillOpacity={0.2} />}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
