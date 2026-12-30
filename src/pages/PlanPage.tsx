import { useState, type ReactNode } from 'react'
import { AllocationForm, IncomeForm, RecurringForm } from '../components/forms'
import { Card, EmptyState, OwnershipBadge, PersonChip } from '../components/ui'
import { formatDate, monthLabel } from '../domain/dates'
import { CATEGORY_GROUPS } from '../domain/defaults'
import { formatMoney, formatPct, sum } from '../domain/money'
import { allocatedPctOf, netOf, projectMonth, remainingOf } from '../domain/projections'
import { amountInMonth, countInMonth, FREQUENCY_LABELS, nextOccurrence } from '../domain/recurrence'
import type { Allocation, IncomeSource, RecurringItem, Schedule, YearMonth } from '../domain/schema'
import { scopedAmount } from '../domain/splits'
import { useBudget } from '../state/budget'

const fmt = (c: number) => (c === 0 ? '–' : formatMoney(c, { cents: false }))

/** Months where a weekly/fortnightly schedule fires more often than usual (e.g. 3 pays). */
function extraMonths(schedule: Schedule, months: YearMonth[]): Set<YearMonth> {
  if (!['weekly', 'fortnightly'].includes(schedule.frequency)) return new Set()
  const counts = months.map((m) => countInMonth(schedule, m))
  const min = Math.min(...counts.filter((c) => c > 0))
  return new Set(months.filter((_, i) => counts[i] > min))
}

function GridRow({
  label,
  meta,
  values,
  highlight,
  onClick,
  className,
}: {
  label: ReactNode
  meta?: ReactNode
  values: number[]
  highlight?: Set<number>
  onClick?: () => void
  className?: string
}) {
  return (
    <tr className={`${onClick ? 'clickable' : ''} ${className ?? ''}`} onClick={onClick}>
      <td className="sticky-col" style={{ minWidth: 280 }}>
        <div>{label}</div>
        {meta && (
          <div className="row small muted" style={{ marginTop: 2, gap: 6 }}>
            {meta}
          </div>
        )}
      </td>
      {values.map((v, i) => (
        <td key={i} className={`num ${highlight?.has(i) ? 'cell-highlight' : ''}`}>
          {fmt(v)}
        </td>
      ))}
      <td className="num" style={{ fontWeight: 700 }}>
        {fmt(sum(values))}
      </td>
    </tr>
  )
}

function GridHead({ months, first }: { months: YearMonth[]; first: string }) {
  return (
    <thead>
      <tr>
        <th className="sticky-col">{first}</th>
        {months.map((m) => (
          <th key={m} className="num">
            {monthLabel(m)}
          </th>
        ))}
        <th className="num">FY total</th>
      </tr>
    </thead>
  )
}

export function PlanPage() {
  const b = useBudget()
  const { household, plan, months, scope, ctx, today } = b
  const [editing, setEditing] = useState<
    | { kind: 'income'; item?: IncomeSource }
    | { kind: 'recurring'; item?: RecurringItem }
    | { kind: 'allocation'; item?: Allocation }
    | null
  >(null)

  const figures = months.map((m) => projectMonth(plan, household, m, scope, ctx))
  const person = (id: string) => household.people.find((p) => p.id === id)
  const category = (id: string) => household.categories.find((c) => c.id === id)
  const account = (id?: string) => household.accounts.find((a) => a.id === id)

  const lineValues = (line: { amount: number; schedule: Schedule; overrides?: Record<string, number> }, ownership: RecurringItem['ownership']) =>
    months.map((m) => scopedAmount(amountInMonth(line, m), ownership, scope, ctx))
  const highlightIdx = (s: Schedule) => {
    const extra = extraMonths(s, months)
    return new Set(months.map((m, i) => (extra.has(m) ? i : -1)).filter((i) => i >= 0))
  }

  const groups = [...new Set([...CATEGORY_GROUPS, ...household.categories.map((c) => c.group)])]
  const recurringByGroup = groups
    .map((g) => ({
      group: g,
      items: plan.recurring
        .filter((r) => (category(r.categoryId)?.group ?? 'Other') === g)
        .map((r) => ({ r, values: lineValues(r, r.ownership) }))
        .filter((x) => sum(x.values) !== 0),
    }))
    .filter((g) => g.items.length > 0)

  return (
    <>
      <div className="page-header">
        <h1>Plan</h1>
        <div className="row">
          <button className="btn" onClick={() => setEditing({ kind: 'income' })}>
            + Income
          </button>
          <button className="btn" onClick={() => setEditing({ kind: 'recurring' })}>
            + Recurring expense
          </button>
          <button className="btn" onClick={() => setEditing({ kind: 'allocation' })}>
            + Allocation
          </button>
        </div>
      </div>

      <Card title="Budget summary" actions={<span className="muted small">Highlighted = extra pay / payment that month</span>}>
        <div className="table-wrap">
          <table className="table">
            <GridHead months={months} first="" />
            <tbody>
              <GridRow label="Net income" values={figures.map((f) => f.income)} />
              <GridRow label="Total expenses" values={figures.map((f) => f.expenses)} />
              <GridRow label={<strong>Net balance</strong>} values={figures.map(netOf)} className="total-row" />
              <GridRow label="Savings & investments" values={figures.map((f) => f.savings)} />
              <GridRow label="Spendable" values={figures.map((f) => f.spending)} />
              <tr className="total-row">
                <td className="sticky-col">Remaining</td>
                {figures.map((f, i) => (
                  <td key={i} className={`num ${remainingOf(f) < 0 ? 'neg' : ''}`}>
                    {remainingOf(f) < 0 ? 'LOSS ' : ''}
                    {fmt(remainingOf(f))}
                  </td>
                ))}
                <td className="num">{fmt(sum(figures.map(remainingOf)))}</td>
              </tr>
              <tr>
                <td className="sticky-col muted">Allocated %</td>
                {figures.map((f, i) => (
                  <td key={i} className="num muted">
                    {formatPct(allocatedPctOf(f))}
                  </td>
                ))}
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Income & pay cycles">
        {plan.incomes.length === 0 ? (
          <EmptyState title="No income yet">Add each person’s pay – weekly, fortnightly or monthly.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <GridHead months={months} first="Source" />
              <tbody>
                {plan.incomes.map((i) => (
                  <GridRow
                    key={i.id}
                    onClick={() => setEditing({ kind: 'income', item: i })}
                    label={i.name}
                    meta={
                      <>
                        <PersonChip person={person(i.personId)} />
                        <span>
                          {FREQUENCY_LABELS[i.schedule.frequency]} · {formatMoney(i.netAmount)}
                        </span>
                        {nextOccurrence(i.schedule, today) && <span>· next {formatDate(nextOccurrence(i.schedule, today)!)}</span>}
                      </>
                    }
                    values={lineValues({ ...i, amount: i.netAmount }, { type: 'personal', personId: i.personId })}
                    highlight={highlightIdx(i.schedule)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Recurring expenses">
        {recurringByGroup.length === 0 ? (
          <EmptyState title="No recurring expenses in this view">Add rent, bills and subscriptions with their frequency.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <GridHead months={months} first="Expense" />
              <tbody>
                {recurringByGroup.map(({ group, items }) => (
                  <GroupRows key={group} group={group} months={months} totals={months.map((_, i) => sum(items.map((x) => x.values[i])))}>
                    {items.map(({ r, values }) => (
                      <GridRow
                        key={r.id}
                        onClick={() => setEditing({ kind: 'recurring', item: r })}
                        label={r.name}
                        meta={
                          <>
                            <OwnershipBadge ownership={r.ownership} people={household.people} ctx={ctx} />
                            <span>
                              {FREQUENCY_LABELS[r.schedule.frequency]} · {formatMoney(r.amount)}
                            </span>
                            {account(r.accountId) && <span>· {account(r.accountId)!.name}</span>}
                          </>
                        }
                        values={values}
                        highlight={highlightIdx(r.schedule)}
                      />
                    ))}
                  </GroupRows>
                ))}
                <GridRow label={<strong>Total expenses</strong>} values={figures.map((f) => f.expenses)} className="total-row" />
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Savings & spending allocations">
        {plan.allocations.length === 0 ? (
          <EmptyState title="No allocations yet">Plan monthly amounts into buckets like Emergency fund, Travel or Spendable.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <GridHead months={months} first="Bucket" />
              <tbody>
                {plan.allocations.map((a) => {
                  const bucket = household.buckets.find((x) => x.id === a.bucketId)
                  return (
                    <GridRow
                      key={a.id}
                      onClick={() => setEditing({ kind: 'allocation', item: a })}
                      label={
                        <span className="row">
                          <span className="dot" style={{ background: bucket?.colour }} />
                          {bucket?.name ?? 'Unknown bucket'}
                        </span>
                      }
                      meta={<OwnershipBadge ownership={a.ownership} people={household.people} ctx={ctx} />}
                      values={lineValues(a, a.ownership)}
                    />
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing?.kind === 'income' && <IncomeForm existing={editing.item} onClose={() => setEditing(null)} />}
      {editing?.kind === 'recurring' && <RecurringForm existing={editing.item} onClose={() => setEditing(null)} />}
      {editing?.kind === 'allocation' && <AllocationForm existing={editing.item} onClose={() => setEditing(null)} />}
    </>
  )
}

function GroupRows({
  group,
  months,
  totals,
  children,
}: {
  group: string
  months: YearMonth[]
  totals: number[]
  children: ReactNode
}) {
  return (
    <>
      <tr className="group-row">
        <td className="sticky-col">{group}</td>
        {months.map((m, i) => (
          <td key={m} className="num">
            {fmt(totals[i])}
          </td>
        ))}
        <td className="num">{fmt(sum(totals))}</td>
      </tr>
      {children}
    </>
  )
}
