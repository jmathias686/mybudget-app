import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { addDays, formatDate, monthLabel, monthOf } from '../domain/dates'
import { formatMoney, formatPct, parseMoney } from '../domain/money'
import { moneyPlan, type MoneyLine } from '../domain/moneyPlan'
import { FREQUENCY_LABELS, nextOccurrence } from '../domain/recurrence'
import type { Allocation, Bucket } from '../domain/schema'
import { useBudget } from '../state/budget'
import { AllocationForm } from './forms'
import { bucketIcon } from './icons'
import { MoneyInput } from './inputs'
import { Card, PersonChip, Segmented } from './ui'

const COLOURS = { bills: 'var(--danger)', savings: 'var(--primary)', spending: '#f59e0b', free: 'var(--success)', over: 'var(--danger)' }

/** Inline "change the amount from the next transfer" editor for one regular transfer. */
function SeriesAmount({ alloc }: { alloc: Allocation }) {
  const b = useBudget()
  const [value, setValue] = useState((alloc.amount / 100).toFixed(0))
  // Spending money has no transfer occurrences, so use the series' own next date.
  const next = nextOccurrence(alloc.schedule, addDays(b.today, 1))
  const nextDate = next && (!alloc.schedule.endDate || next <= alloc.schedule.endDate) ? next : null
  const cents = parseMoney(value)
  const changed = cents !== null && cents !== alloc.amount
  const account = b.household.accounts.find((a) => a.id === alloc.accountId)?.name
  const save = async () => {
    if (cents === null || cents < 0) return
    if (nextDate) await b.splitSeries('allocations', alloc.id, nextDate, { amount: cents })
    else await b.savePlanItem('allocations', { ...alloc, amount: cents })
  }
  return (
    <div className="mp-series">
      <MoneyInput value={value} onChange={setValue} ariaLabel="Amount per transfer" />
      <span className="small muted">
        {FREQUENCY_LABELS[alloc.schedule.frequency].toLowerCase()}
        {account ? ` · from ${account}` : ''}
        {changed && nextDate ? ` · applies from ${formatDate(nextDate)}` : ''}
      </span>
      {changed && (
        <button className="btn btn-sm btn-primary" disabled={b.saving} onClick={save}>
          Save
        </button>
      )}
    </div>
  )
}

function LineRow({ line, label, onAdd }: { line: MoneyLine; label: ReactNode; onAdd: (bucket: Bucket) => void }) {
  return (
    <div className="mp-line">
      <div className="mp-line-head">
        <span className="row" style={{ gap: 6 }}>
          <span aria-hidden>{bucketIcon(line.bucket)}</span>
          {label}
          <Link
            className="small stat-link"
            title="See these transactions"
            to={`/transactions?${new URLSearchParams(
              line.bucket.kind === 'spending'
                ? { month: 'all', recurring: '1', type: 'expense', owner: line.owner ?? 'shared' }
                : { month: 'all', recurring: '1', type: 'savings', goal: line.bucket.id },
            )}`}
          >
            ›
          </Link>
        </span>
        <span className="num">
          <strong>{formatMoney(line.amount, { cents: false })}</strong>
          <span className="small muted">/mo</span>
        </span>
      </div>
      {line.series.map((a) => (
        <SeriesAmount key={a.id} alloc={a} />
      ))}
      <button className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => onAdd(line.bucket)}>
        + {line.series.length ? 'Add another' : 'Set an amount'}
      </button>
    </div>
  )
}

/** Plan tab: where every dollar of income goes – Bills → Savings → Spending money → Not yet planned. */
export function MoneyPlanCard() {
  const b = useBudget()
  const { household, months, scope, ctx, today } = b
  const plan = b.filtered.plan
  const thisMonth = months.includes(monthOf(today)) ? monthOf(today) : months[0]
  const [period, setPeriod] = useState<'avg' | 'month'>('avg')
  const [adding, setAdding] = useState<Bucket | null>(null)
  const mp = useMemo(
    () => moneyPlan(plan, household, period === 'avg' ? months : [thisMonth], scope, ctx, today),
    [plan, household, period, months, thisMonth, scope, ctx, today],
  )
  const person = (id: string) => household.people.find((p) => p.id === id)
  const sharedPot = mp.spending.pots.find((p) => p.owner === 'shared')
  const planned = mp.bills + mp.savings.total + mp.spending.total
  const scale = Math.max(mp.income, planned, 1)
  const segments = [
    { key: 'bills', label: 'Bills', value: mp.bills, colour: COLOURS.bills },
    { key: 'savings', label: 'Savings', value: mp.savings.total, colour: COLOURS.savings },
    { key: 'spending', label: 'Spending money', value: mp.spending.total, colour: COLOURS.spending },
    mp.notPlanned >= 0
      ? { key: 'free', label: 'Not yet planned', value: mp.notPlanned, colour: COLOURS.free }
      : { key: 'over', label: 'Over-planned', value: -mp.notPlanned, colour: COLOURS.over },
  ]

  const addShared = async () => {
    const id = `b-shared-spending`
    const ok = await b.updateHousehold((h) =>
      h.buckets.some((x) => x.id === id)
        ? h
        : {
            ...h,
            buckets: [
              ...h.buckets,
              { id, name: 'Shared spending', kind: 'spending', ownership: { type: 'joint', split: { method: 'household-default' } }, openingBalance: 0, colour: '#f59e0b', archived: false },
            ],
          },
    )
    if (ok) setAdding({ id, name: 'Shared spending', kind: 'spending', ownership: { type: 'joint', split: { method: 'household-default' } }, openingBalance: 0, colour: '#f59e0b', archived: false })
  }

  return (
    <Card
      title="Money plan"
      actions={
        <Segmented
          label="Period"
          value={period}
          onChange={setPeriod}
          options={[
            { value: 'avg', label: 'Average month' },
            { value: 'month', label: monthLabel(thisMonth) },
          ]}
        />
      }
    >
      <p className="small muted" style={{ marginTop: 0 }}>
        Every dollar of income goes to <strong>bills</strong>, <strong>savings</strong> or <strong>spending money</strong>. Aim for $0 not yet
        planned.
      </p>
      <div className="mp-bar" role="img" aria-label={segments.map((s) => `${s.label} ${formatMoney(s.value, { cents: false })}`).join(', ')}>
        {segments
          .filter((s) => s.value > 0)
          .map((s) => (
            <span key={s.key} style={{ width: `${(s.value / scale) * 100}%`, background: s.colour }} title={`${s.label} ${formatMoney(s.value)}`} />
          ))}
      </div>
      <div className="mp-legend">
        <div>
          <span className="stat-label">Income</span>
          <strong className="num">{formatMoney(mp.income, { cents: false })}</strong>
        </div>
        {segments.map((s) => (
          <div key={s.key}>
            <span className="stat-label">
              <span className="dot" style={{ background: s.colour }} /> {s.label}
            </span>
            <strong className={`num ${s.key === 'over' ? 'neg' : ''}`}>{formatMoney(s.value, { cents: false })}</strong>
            <span className="small muted">{mp.income ? formatPct(s.value / mp.income) : ''}</span>
          </div>
        ))}
      </div>

      <div className="mp-sections">
        <section>
          <h3>Income</h3>
          <div className="row small">
            {Object.entries(mp.incomeByPerson).map(([id, v]) => (
              <span key={id} className="row" style={{ gap: 4 }}>
                <PersonChip person={person(id)} /> {formatMoney(v, { cents: false })}/mo
              </span>
            ))}
            <Link to="/recurring">Pay & income →</Link>
          </div>
        </section>
        <section>
          <h3>
            Bills <span className="num">{formatMoney(mp.bills, { cents: false })}/mo</span>
          </h3>
          <span className="small muted">
            Regular expenses including loan repayments – they’re counted automatically. <Link to="/recurring">Manage bills →</Link>
          </span>
        </section>
        <section>
          <h3>
            Savings <span className="num">{formatMoney(mp.savings.total, { cents: false })}/mo</span>
          </h3>
          <span className="small muted">Money put aside for goals and investments – it isn’t spent.</span>
          {mp.savings.goals.map((g) => (
            <LineRow key={g.bucket.id} line={g} label={g.bucket.name} onAdd={setAdding} />
          ))}
          {mp.savings.invested > 0 && (
            <div className="mp-line">
              <div className="mp-line-head">
                <span>📈 Invested by account transfers</span>
                <span className="num">
                  <strong>{formatMoney(mp.savings.invested, { cents: false })}</strong>
                  <span className="small muted">/mo</span>
                </span>
              </div>
              <Link className="small" to="/accounts">
                Scheduled transfers →
              </Link>
            </div>
          )}
        </section>
        <section>
          <h3>
            Spending money <span className="num">{formatMoney(mp.spending.total, { cents: false })}/mo</span>
          </h3>
          <span className="small muted">
            For everyday and one-off spending (eating out, clothes, fun). Each person’s own one-off spending comes out of theirs; shared
            one-off spending comes out of the shared pot.
          </span>
          {mp.spending.pots.map((p) => (
            <LineRow
              key={p.bucket.id}
              line={p}
              label={
                p.owner === 'shared' ? (
                  <strong>Shared spending money</strong>
                ) : (
                  <span className="row" style={{ gap: 4 }}>
                    <PersonChip person={person(p.owner!)} /> spending money
                  </span>
                )
              }
              onAdd={setAdding}
            />
          ))}
          {!sharedPot && (
            <button className="btn btn-sm" style={{ alignSelf: 'flex-start', whiteSpace: 'normal', textAlign: 'left' }} onClick={addShared} disabled={b.saving}>
              + Shared spending money (groceries, eating out together…)
            </button>
          )}
        </section>
        <section>
          <h3>
            {mp.notPlanned >= 0 ? 'Not yet planned' : 'Over-planned'}{' '}
            <span className={`num ${mp.notPlanned < 0 ? 'neg' : ''}`}>{formatMoney(mp.notPlanned, { cents: false })}/mo</span>
          </h3>
          <span className="small muted">
            {mp.notPlanned > 0
              ? 'Income not given a job yet – add it to a savings goal or spending money above.'
              : mp.notPlanned < 0
                ? 'Bills, savings and spending money add up to more than income – reduce one of them.'
                : 'Every dollar has a job. 🎉'}
          </span>
        </section>
      </div>
      <details className="small muted" style={{ marginTop: 8 }}>
        <summary>What do these mean?</summary>
        <ul>
          <li>
            <strong>Bills</strong>: regular expenses (rent/mortgage, utilities, subscriptions, insurance) – set up in Recurring.
          </li>
          <li>
            <strong>Savings</strong>: regular transfers into goals (held in an account, e.g. the offset) and investments.
          </li>
          <li>
            <strong>Spending money</strong>: what each of you (and the household together) can spend on one-off purchases each month. The
            Dashboard shows how much is left.
          </li>
          <li>
            <strong>Not yet planned</strong>: income minus all of the above.
          </li>
        </ul>
      </details>
      {adding && <AllocationForm defaultBucketId={adding.id} defaultStart={today} onClose={() => setAdding(null)} />}
    </Card>
  )
}
