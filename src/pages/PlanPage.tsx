import { useState, type ReactNode } from 'react'
import { MoneyPlanCard } from '../components/MoneyPlan'
import { categoryIcon } from '../components/icons'
import { CategoryBudgetsEditor } from '../components/Budgets'
import { PlanRollover } from '../components/PlanRollover'
import { useIsPhone } from '../components/useMediaQuery'
import { AllocationForm, IncomeForm, RecurringForm } from '../components/forms'
import { Card, EmptyState, OwnershipBadge, PersonChip } from '../components/ui'
import { formatDate, monthLabel, monthOf } from '../domain/dates'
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
  const { household, months, scope, ctx, today } = b
  const plan = b.filtered.plan
  const narrowed = b.filtering || scope.kind !== 'household'
  const [editing, setEditing] = useState<
    | { kind: 'income'; item?: IncomeSource }
    | { kind: 'recurring'; item?: RecurringItem }
    | { kind: 'allocation'; item?: Allocation }
    | null
  >(null)

  const isPhone = useIsPhone()
  const [phoneMonth, setPhoneMonth] = useState(() => (months.includes(monthOf(today)) ? monthOf(today) : months[0]))
  const figures = months.map((m) => projectMonth(plan, household, m, scope, ctx))
  const person = (id: string) => household.people.find((p) => p.id === id)
  const category = (id: string) => household.categories.find((c) => c.id === id)
  const account = (id?: string) => household.accounts.find((a) => a.id === id)

  const lineValues = (line: { amount: number; schedule: Schedule; overrides?: Record<string, number> }, ownership: RecurringItem['ownership']) =>
    months.map((m) => scopedAmount(amountInMonth(line, m), ownership, scope, ctx))
  // In a person / joint view, hide lines with nothing for them (like regular expenses below).
  const incomes = plan.incomes.filter(
    (i) => scope.kind === 'household' || sum(lineValues({ ...i, amount: i.netAmount }, { type: 'personal', personId: i.personId })) !== 0,
  )
  const allocations = plan.allocations.filter((a) => scope.kind === 'household' || sum(lineValues(a, a.ownership)) !== 0)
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

  const forms = (
    <>
      {editing?.kind === 'income' && <IncomeForm existing={editing.item} onClose={() => setEditing(null)} />}
      {editing?.kind === 'recurring' && <RecurringForm existing={editing.item} onClose={() => setEditing(null)} />}
      {editing?.kind === 'allocation' && <AllocationForm existing={editing.item} onClose={() => setEditing(null)} />}
    </>
  )
  const addButtons = (
    <div className="row">
      <button className="btn btn-sm" onClick={() => setEditing({ kind: 'income' })}>
        + Income
      </button>
      <button className="btn btn-sm" onClick={() => setEditing({ kind: 'recurring' })}>
        + Regular expense
      </button>
      <button className="btn btn-sm" onClick={() => setEditing({ kind: 'allocation' })}>
        + Savings
      </button>
    </div>
  )

  if (isPhone) {
    const i = months.indexOf(phoneMonth)
    const f = figures[i]
    const amountFor = (values: number[]) => values[i]
    const listRow = (key: string, icon: string, title: string, meta: ReactNode, value: number, onClick: () => void) => (
      <button key={key} className="plan-row" onClick={onClick}>
        <span className="tx-icon" aria-hidden>
          {icon}
        </span>
        <span className="tx-main">
          <span className="tx-title">{title}</span>
          <span className="tx-meta small muted">{meta}</span>
        </span>
        <span className="num" style={{ fontWeight: 700 }}>
          {fmt(value)}
        </span>
      </button>
    )
    return (
      <>
        <div className="page-header">
          <h1>Plan</h1>
          {addButtons}
        </div>
        <PlanRollover />
        <MoneyPlanCard />
        <div className="month-strip" role="group" aria-label="Month">
          {months.map((m) => (
            <button key={m} className="choice" aria-pressed={m === phoneMonth} onClick={() => setPhoneMonth(m)}>
              {monthLabel(m, 'short-year')}
            </button>
          ))}
        </div>
        <Card title={monthLabel(phoneMonth, 'long')}>
          <dl className="summary-list">
            <dt>Income</dt>
            <dd className="num pos">{fmt(f.income)}</dd>
            <dt>Bills</dt>
            <dd className="num">−{fmt(f.expenses)}</dd>
            <dt>
              <strong>After bills</strong>
            </dt>
            <dd className="num">
              <strong>{fmt(netOf(f))}</strong>
            </dd>
            <dt>Savings</dt>
            <dd className="num">{fmt(f.savings)}</dd>
            <dt>Spending money</dt>
            <dd className="num">{fmt(f.spending)}</dd>
            <dt>
              <strong>Not yet planned</strong>
            </dt>
            <dd className={`num ${remainingOf(f) < 0 ? 'neg' : ''}`}>
              <strong>{fmt(remainingOf(f))}</strong>
            </dd>
          </dl>
        </Card>
        <Card title="Income">
          {incomes.length === 0 ? (
            <EmptyState title={narrowed ? 'No income in this view' : 'No income yet'} />
          ) : (
            incomes.map((inc) =>
              listRow(
                inc.id,
                '💼',
                inc.name,
                <>
                  <PersonChip person={person(inc.personId)} /> {FREQUENCY_LABELS[inc.schedule.frequency]} · {formatMoney(inc.netAmount)}
                </>,
                amountFor(lineValues({ ...inc, amount: inc.netAmount }, { type: 'personal', personId: inc.personId })),
                () => setEditing({ kind: 'income', item: inc }),
              ),
            )
          )}
        </Card>
        <Card title="Regular expenses">
          {recurringByGroup.length === 0 ? (
            <EmptyState title="No regular expenses in this view" />
          ) : (
            recurringByGroup.map(({ group, items }) => (
              <div key={group}>
                <div className="tx-day">{group}</div>
                {items.map(({ r, values }) =>
                  listRow(
                    r.id,
                    categoryIcon(category(r.categoryId)),
                    r.name,
                    <>
                      <OwnershipBadge ownership={r.ownership} people={household.people} ctx={ctx} />{' '}
                      {FREQUENCY_LABELS[r.schedule.frequency]} · {formatMoney(r.amount)}
                    </>,
                    values[i],
                    () => setEditing({ kind: 'recurring', item: r }),
                  ),
                )}
              </div>
            ))
          )}
        </Card>
        <Card title="Savings & spending money">
          {allocations.length === 0 ? (
            <EmptyState title={narrowed ? 'No savings in this view' : 'No allocations yet'} />
          ) : (
            allocations.map((a) => {
              const bucket = household.buckets.find((x) => x.id === a.bucketId)
              return listRow(
                a.id,
                '🏦',
                bucket?.name ?? 'Bucket',
                <>
                  <OwnershipBadge ownership={a.ownership} people={household.people} ctx={ctx} /> {FREQUENCY_LABELS[a.schedule.frequency]}
                </>,
                lineValues(a, a.ownership)[i],
                () => setEditing({ kind: 'allocation', item: a }),
              )
            })
          )}
        </Card>
        <CategoryBudgetsEditor />
        {forms}
      </>
    )
  }

  return (
    <>
      <div className="page-header">
        <h1>Plan</h1>
        {addButtons}
      </div>
      <PlanRollover />
      <MoneyPlanCard />

      <Card title="Budget summary" actions={<span className="muted small">Highlighted = extra pay / payment that month</span>}>
        <div className="table-wrap">
          <table className="table">
            <GridHead months={months} first="" />
            <tbody>
              <GridRow label="Income" values={figures.map((f) => f.income)} />
              <GridRow label="Bills" values={figures.map((f) => f.expenses)} />
              <GridRow label={<strong>After bills</strong>} values={figures.map(netOf)} className="total-row" />
              <GridRow label="Savings" values={figures.map((f) => f.savings)} />
              <GridRow label="Spending money" values={figures.map((f) => f.spending)} />
              <tr className="total-row">
                <td className="sticky-col">Not yet planned</td>
                {figures.map((f, i) => (
                  <td key={i} className={`num ${remainingOf(f) < 0 ? 'neg' : ''}`}>
                    {remainingOf(f) < 0 ? 'Over ' : ''}
                    {fmt(remainingOf(f))}
                  </td>
                ))}
                <td className="num">{fmt(sum(figures.map(remainingOf)))}</td>
              </tr>
              <tr>
                <td className="sticky-col muted">Planned %</td>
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
        {incomes.length === 0 ? (
          <EmptyState title={narrowed ? 'No income in this view' : 'No income yet'}>{!narrowed && 'Add each person’s pay – weekly, fortnightly or monthly.'}</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <GridHead months={months} first="Source" />
              <tbody>
                {incomes.map((i) => (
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

      <Card title="Regular expenses">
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

      <CategoryBudgetsEditor />

      <Card title="Savings & spending money">
        {allocations.length === 0 ? (
          <EmptyState title={narrowed ? 'No savings in this view' : 'No allocations yet'}>
            {!narrowed && 'Plan monthly amounts into goals like Emergency fund or Travel, and each person’s spending money.'}
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <GridHead months={months} first="Bucket" />
              <tbody>
                {allocations.map((a) => {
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

      {forms}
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
