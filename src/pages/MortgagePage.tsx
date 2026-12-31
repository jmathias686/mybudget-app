import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { AccountForm } from '../components/AccountForm'
import { accountLabel } from '../components/accountMeta'
import { InterestPrincipalChart, MortgageProjectionChart } from '../components/charts'
import { bucketIcon } from '../components/icons'
import { MoneyInput } from '../components/inputs'
import { LoanBalanceForm, LoanForm } from '../components/LoanForm'
import { LoanRepaymentCheck } from '../components/LoanRepaymentCheck'
import { useLoanView } from '../components/loanView'
import { Alert, Card, EmptyState, Field, Money, Stat } from '../components/ui'
import { formatDate, fyLabel } from '../domain/dates'
import { loanSeries, possibleRepaymentSeries } from '../domain/loans'
import { formatMoney, formatPct, parseMoney, sum } from '../domain/money'
import { FREQUENCY_LABELS } from '../domain/recurrence'
import type { WhatIf } from '../domain/mortgage'
import type { Account, Loan } from '../domain/schema'
import { useBudget } from '../state/budget'

const PER: Record<Loan['repaymentFrequency'], string> = { weekly: 'week', fortnightly: 'fortnight', monthly: 'month' }

function duration(months: number | null) {
  if (months === null) return '—'
  const y = Math.floor(months / 12)
  const m = months % 12
  return [y ? `${y} yr` : '', m ? `${m} mo` : ''].filter(Boolean).join(' ') || 'under a month'
}
const monthYear = (d: string | null) => (d ? formatDate(d).replace(/^\d+ /, '') : 'Not repaid')

/** The regular expenses that count this loan's repayments in the selected financial year. */
function LoanRepaymentsCard({ loan, onEdit }: { loan: Loan; onEdit: () => void }) {
  const b = useBudget()
  const { household, plan, today } = b
  const [linkId, setLinkId] = useState('')
  const parts = loanSeries(loan, b.plans, plan)
  const ids = new Set(parts.map((p) => p.id))
  const entries = b.scheduled.filter((e) => e.kind === 'recurring' && ids.has(e.itemId) && !e.skipped)
  const upcoming = entries.filter((e) => e.date >= today).slice(0, 6)
  const current = parts.find((p) => p.schedule.startDate <= today && (!p.schedule.endDate || p.schedule.endDate >= today))
  const account = (id?: string) => household.accounts.find((a) => a.id === id)?.name ?? '—'
  const others = possibleRepaymentSeries(loan, household, b.plans, plan)

  return (
    <Card title="Repayments counted as expenses" actions={<Link to="/recurring">Recurring →</Link>}>
      {!loan.countRepayments ? (
        <span className="small muted">
          Repayments aren’t counted as expenses for this loan.{' '}
          <button className="btn btn-sm btn-ghost" onClick={onEdit}>
            Turn on
          </button>
        </span>
      ) : parts.length === 0 ? (
        <EmptyState title={`No repayments counted in ${fyLabel(b.fy)}`}>Use the banner above or Edit the loan to count them.</EmptyState>
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          <div className="row small">
            <span>
              {fyLabel(b.fy)}: <strong>{entries.length}</strong> repayments · <strong>{formatMoney(sum(entries.map((e) => e.amount)), { cents: false })}</strong>
            </span>
            {current && current.amount !== loan.repayment && (
              <span className="chip neg">
                Counting {formatMoney(current.amount)} but the loan says {formatMoney(loan.repayment)} – edit the loan to update from the next
                repayment
              </span>
            )}
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Series</th>
                  <th>From</th>
                  <th>To</th>
                  <th className="num">Amount</th>
                  <th>Paid from</th>
                </tr>
              </thead>
              <tbody>
                {parts.map((p) => (
                  <tr key={p.id}>
                    <td>
                      {p.name} <span className="muted small">· {FREQUENCY_LABELS[p.schedule.frequency].toLowerCase()}</span>
                    </td>
                    <td>{formatDate(p.schedule.startDate)}</td>
                    <td>{p.schedule.endDate ? formatDate(p.schedule.endDate) : 'ongoing'}</td>
                    <td className="num">{formatMoney(p.amount)}</td>
                    <td>{account(p.accountId)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {upcoming.length > 0 && (
            <div className="small">
              Next: {upcoming.map((e) => `${formatDate(e.date).replace(/ \d{4}$/, '')} ${formatMoney(e.amount, { cents: false })}`).join(' · ')}
            </div>
          )}
        </div>
      )}
      {loan.countRepayments && others.length > 0 && (
        <div className="row small" style={{ marginTop: 10 }}>
          <select className="input" style={{ width: 'auto', maxWidth: '100%' }} aria-label="Existing expense" value={linkId} onChange={(e) => setLinkId(e.target.value)}>
            <option value="">Already have your own mortgage expense? Pick it…</option>
            {others.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} · {formatMoney(r.amount)} {FREQUENCY_LABELS[r.schedule.frequency].toLowerCase()}
              </option>
            ))}
          </select>
          <button
            className="btn btn-sm"
            disabled={!linkId || b.saving}
            onClick={async () => {
              const name = others.find((r) => r.id === linkId)?.name
              if (!confirm(`Use “${name}” for ${loan.name}'s repayments? Repayments counted twice in the same period are removed.`)) return
              if (await b.saveLoan(loan, [linkId])) setLinkId('')
            }}
          >
            Use for this loan
          </button>
        </div>
      )}
    </Card>
  )
}

function LoanPanel({ loan }: { loan: Loan }) {
  const b = useBudget()
  const { today } = b
  const [editing, setEditing] = useState<'loan' | 'balance' | Account | null>(null)
  const [growth, setGrowth] = useState(false)
  const [extra, setExtra] = useState('')
  const [extraOffset, setExtraOffset] = useState('')
  const [rate, setRate] = useState('')
  const [showSchedule, setShowSchedule] = useState(false)
  const baseWhatIf = useMemo<WhatIf>(() => ({ includeOffsetGrowth: growth }), [growth])
  const whatIf = useMemo<WhatIf>(
    () => ({
      includeOffsetGrowth: growth,
      extraPerRepayment: parseMoney(extra) ?? 0,
      extraOffsetPerMonth: parseMoney(extraOffset) ?? 0,
      annualRatePct: rate.trim() && Number.isFinite(Number(rate)) ? Number(rate) : undefined,
    }),
    [growth, extra, extraOffset, rate],
  )
  const view = useLoanView(loan, baseWhatIf)
  const scenario = useLoanView(loan, whatIf)
  const s = view.status
  const hasWhatIf = !!(whatIf.extraPerRepayment || whatIf.extraOffsetPerMonth || whatIf.annualRatePct !== undefined)
  const per = PER[loan.repaymentFrequency]

  return (
    <>
      <Card
        title={
          <span className="row">
            <span aria-hidden>🏠</span>
            <h2>{loan.name}</h2>
            <span className="muted small">
              {loan.lender && `${loan.lender} · `}
              {loan.annualRatePct}% p.a. · {loan.repaymentType === 'interest-only' ? 'Interest only' : 'P&I'} ·{' '}
              {formatMoney(loan.repayment)}/{per}
            </span>
          </span>
        }
        actions={
          <>
            <button className="btn btn-sm btn-primary" onClick={() => setEditing('balance')}>
              Update balance
            </button>
            <button className="btn btn-sm" onClick={() => setEditing('loan')}>
              Edit
            </button>
          </>
        }
      >
        <div className="grid grid-kpi">
          <Stat
            label="Loan balance"
            value={<Money cents={s.estimatedBalance} />}
            sub={loan.balanceAsOf < today ? `Estimated – last updated ${formatDate(loan.balanceAsOf)}` : 'As of today'}
          />
          <Stat label="Offset" value={<Money cents={s.offset} />} sub="Money in linked offset accounts" />
          <Stat
            label="Net debt"
            value={<Money cents={s.netDebt} />}
            sub={s.lvr !== null ? `LVR ${formatPct(s.lvr, 1)} of property value` : 'Interest is charged on this'}
          />
          <Stat
            label="Interest this month"
            value={<Money cents={s.interestPerMonth} />}
            sub={
              <>
                ≈ {formatMoney(s.principalPerMonth, { cents: false })} principal of {formatMoney(s.repaymentPerMonth, { cents: false })} repaid
              </>
            }
          />
          <Stat
            label="Offset saves"
            value={<span className="pos">{formatMoney(s.interestSavedPerMonth)}/mo</span>}
            sub={`${formatMoney(s.interestSaved, { cents: false })} interest over the loan`}
          />
          <Stat
            label="Paid off"
            value={monthYear(s.payoffDate)}
            sub={s.monthsSaved ? <span className="pos">{duration(s.monthsSaved)} sooner thanks to the offset</span> : s.nextRepayment ? `Next repayment ${formatDate(s.nextRepayment)}` : ''}
          />
        </div>
        <label className="row small" style={{ marginTop: 12 }}>
          <input type="checkbox" checked={growth} onChange={(e) => setGrowth(e.target.checked)} />
          Include planned savings into the offset ({formatMoney(view.offsetPerMonth, { cents: false })}/month) in projections
        </label>
        {s.repaymentToKeepTerm !== null && s.repaymentToKeepTerm < loan.repayment && loan.termEndDate && (
          <div style={{ marginTop: 12 }}>
            <Alert kind="info">
              💡 With {growth ? 'your offset and planned offset savings' : `your current offset of ${formatMoney(s.offset, { cents: false })}`} you
              could repay <strong>{formatMoney(s.repaymentToKeepTerm)}</strong> per {per} ({formatMoney(loan.repayment - s.repaymentToKeepTerm)} less)
              and still finish by {formatDate(loan.termEndDate)} – or keep repaying {formatMoney(loan.repayment)} and be debt-free{' '}
              {duration(s.monthsSaved)} earlier.
            </Alert>
          </div>
        )}
        {loan.repaymentType === 'interest-only' && (
          <div style={{ marginTop: 12 }}>
            <Alert kind="warn">Interest-only: the balance doesn’t reduce. Projections assume interest only continues.</Alert>
          </div>
        )}
        <details className="small muted" style={{ marginTop: 12 }}>
          <summary>How these numbers are calculated</summary>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            <li>Interest accrues daily on (loan balance − offset) × {loan.annualRatePct}% ÷ 365, like Australian lenders.</li>
            <li>
              It’s debited {loan.interestChargeDay ? `on day ${loan.interestChargeDay} of each month` : 'with each repayment'} (set the day your bank
              charges interest in Edit if different); repayments come out on their dates, anchored on{' '}
              {formatDate(loan.repaymentStartDate ?? loan.balanceAsOf)}.
            </li>
            <li>
              The balance is rolled forward from your last update ({formatDate(loan.balanceAsOf)}) assuming each scheduled repayment was made.
              Tap <em>Update balance</em> with your statement figure to re-sync.
            </li>
            <li>
              The offset is each linked account’s last balance plus everything recorded in/out of it since (income paid in, bills paid from
              it, transfers and goal savings). Update the account balance to re-sync.
            </li>
            <li>By default the offset is assumed to stay as it is today (like a bank calculator) – tick the box above to include planned savings.</li>
          </ul>
        </details>
      </Card>

      <LoanRepaymentsCard loan={loan} onEdit={() => setEditing('loan')} />

      <Card
        title="Check against your statement"
        actions={
          <button className="btn btn-sm" onClick={() => setShowSchedule((v) => !v)}>
            {showSchedule ? 'Hide' : 'Show next 12 repayments'}
          </button>
        }
      >
        {showSchedule ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th className="num">Repayment</th>
                  <th className="num">Interest</th>
                  <th className="num">Principal</th>
                  <th className="num">Balance after</th>
                </tr>
              </thead>
              <tbody>
                {s.withOffset.periods.slice(0, 12).map((p) => (
                  <tr key={p.n}>
                    <td>{formatDate(p.date)}</td>
                    <td className="num">{formatMoney(p.payment)}</td>
                    <td className="num">{formatMoney(p.interest)}</td>
                    <td className="num">{formatMoney(p.principal)}</td>
                    <td className="num">{formatMoney(p.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <span className="small muted">
            Compare the projected interest and balance with your bank statement. If they differ, check the balance date, rate, repayment
            date, interest charge day and offset balance.
          </span>
        )}
      </Card>

      <div className="grid grid-2">
        <Card title="Balance projection">
          <MortgageProjectionChart withOffset={s.withOffset} withoutOffset={s.withoutOffset} />
        </Card>
        <Card title="Interest vs principal per year">
          <InterestPrincipalChart sim={s.withOffset} />
        </Card>
      </div>

      <div className="grid grid-2">
        <Card title="Offset & goals">
          {view.offsets.length === 0 ? (
            <EmptyState title="No offset account linked">Edit the loan to link one, then hold goals in it from the Goals page.</EmptyState>
          ) : (
            <div className="stack">
              {view.offsets.map(({ account, balance }) => (
                <button key={account.id} className="plan-row" onClick={() => setEditing(account)}>
                  <span className="tx-icon" aria-hidden>
                    🏠
                  </span>
                  <span className="tx-main">
                    <span className="tx-title">{accountLabel(account)}</span>
                    <span className="tx-meta small muted">
                      {account.balanceAsOf ? `Balance from ${formatDate(account.balanceAsOf)} + flows since` : 'From goal savings'} · tap to update
                    </span>
                  </span>
                  <span className="num">
                    <Money cents={balance} />
                  </span>
                </button>
              ))}
              <div className="tx-day">Goals held in the offset</div>
              {view.goals.length === 0 ? (
                <span className="small muted">None yet – on Goals, edit a goal and set “Held in account” to your offset.</span>
              ) : (
                view.goals.map(({ goal, balance }) => (
                  <div key={goal.id} className="row" style={{ justifyContent: 'space-between' }}>
                    <span>
                      {bucketIcon(goal)} {goal.name}
                    </span>
                    <span className="num">
                      <Money cents={balance} />{' '}
                      <span className="small pos">saves ≈ {formatMoney(Math.round((balance * loan.annualRatePct) / 100 / 12))}/mo</span>
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </Card>

        <Card title="What if…">
          <div className="form-grid">
            <Field label={`Extra repayment per ${per}`}>
              <MoneyInput value={extra} onChange={setExtra} />
            </Field>
            <Field label="Extra into offset per month">
              <MoneyInput value={extraOffset} onChange={setExtraOffset} />
            </Field>
            <Field label="Interest rate (% p.a.)">
              <input
                className="input num"
                inputMode="decimal"
                value={rate}
                placeholder={String(loan.annualRatePct)}
                onChange={(e) => setRate(e.target.value)}
                style={{ textAlign: 'left' }}
              />
            </Field>
          </div>
          <div className="table-wrap" style={{ marginTop: 12 }}>
            <table className="table">
              <thead>
                <tr>
                  <th />
                  <th className="num">Current</th>
                  <th className="num">What if</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Paid off</td>
                  <td className="num">{monthYear(s.payoffDate)}</td>
                  <td className="num">{hasWhatIf ? monthYear(scenario.status.payoffDate) : '—'}</td>
                </tr>
                <tr>
                  <td>Interest still to pay</td>
                  <td className="num">{formatMoney(s.withOffset.totalInterest, { cents: false })}</td>
                  <td className="num">{hasWhatIf ? formatMoney(scenario.status.withOffset.totalInterest, { cents: false }) : '—'}</td>
                </tr>
                <tr>
                  <td>Saving vs current</td>
                  <td className="num">—</td>
                  <td className="num pos">
                    {hasWhatIf ? formatMoney(s.withOffset.totalInterest - scenario.status.withOffset.totalInterest, { cents: false }) : '—'}
                  </td>
                </tr>
                <tr>
                  <td>Interest this month</td>
                  <td className="num">{formatMoney(s.interestPerMonth)}</td>
                  <td className="num">{hasWhatIf ? formatMoney(scenario.status.interestPerMonth) : '—'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {editing === 'loan' && <LoanForm existing={loan} onClose={() => setEditing(null)} />}
      {editing === 'balance' && <LoanBalanceForm loan={loan} onClose={() => setEditing(null)} />}
      {editing && typeof editing === 'object' && <AccountForm existing={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

export function MortgagePage() {
  const b = useBudget()
  const [adding, setAdding] = useState(false)
  const loans = b.household.loans.filter((l) => !l.archived)
  return (
    <>
      <div className="page-header">
        <h1>Mortgage</h1>
        <button className="btn btn-primary" onClick={() => setAdding(true)}>
          + Add loan
        </button>
      </div>
      <LoanRepaymentCheck />
      {loans.length === 0 ? (
        <Card>
          <EmptyState title="No loans yet">
            Add your mortgage to track the balance, interest and principal, and see how your offset (and goals held in it) cut interest and
            time off the loan.
          </EmptyState>
        </Card>
      ) : (
        loans.map((l) => <LoanPanel key={l.id} loan={l} />)
      )}
      {adding && <LoanForm onClose={() => setAdding(false)} />}
    </>
  )
}
