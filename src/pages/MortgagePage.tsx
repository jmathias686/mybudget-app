import { useMemo, useState } from 'react'
import { AccountForm } from '../components/AccountForm'
import { accountLabel } from '../components/accountMeta'
import { InterestPrincipalChart, MortgageProjectionChart } from '../components/charts'
import { bucketIcon } from '../components/icons'
import { LoanBalanceForm, LoanForm } from '../components/LoanForm'
import { useLoanView } from '../components/loanView'
import { MoneyInput } from '../components/inputs'
import { Alert, Card, EmptyState, Field, Money, Stat } from '../components/ui'
import { formatDate } from '../domain/dates'
import { formatMoney, formatPct, parseMoney, sum } from '../domain/money'
import type { WhatIf } from '../domain/mortgage'
import type { Account, Loan } from '../domain/schema'
import { useBudget } from '../state/budget'

const PER: Record<Loan['repaymentFrequency'], string> = { weekly: 'week', fortnightly: 'fortnight', monthly: 'month' }

function years(periods: number | null, ppy: number) {
  if (periods === null) return '—'
  const months = Math.round((periods * 12) / ppy)
  const y = Math.floor(months / 12)
  const m = months % 12
  return [y ? `${y} yr` : '', m ? `${m} mo` : ''].filter(Boolean).join(' ') || '0 mo'
}

function LoanPanel({ loan }: { loan: Loan }) {
  const b = useBudget()
  const { household, actuals, today } = b
  const [editing, setEditing] = useState<'loan' | 'balance' | Account | null>(null)
  const [extra, setExtra] = useState('')
  const [extraOffset, setExtraOffset] = useState('')
  const [rate, setRate] = useState('')
  const whatIf = useMemo<WhatIf>(
    () => ({
      extraPerPeriod: parseMoney(extra) ?? 0,
      extraOffsetPerMonth: parseMoney(extraOffset) ?? 0,
      annualRatePct: rate.trim() && Number.isFinite(Number(rate)) ? Number(rate) : undefined,
    }),
    [extra, extraOffset, rate],
  )
  const view = useLoanView(loan)
  const scenario = useLoanView(loan, whatIf)
  const s = view.status
  const ppy = s.periodsPerYear
  const startYear = Number(today.slice(0, 4))
  const hasWhatIf = !!(whatIf.extraPerPeriod || whatIf.extraOffsetPerMonth || whatIf.annualRatePct !== undefined)
  const goalBalance = (id: string) => {
    const g = household.buckets.find((x) => x.id === id)!
    return g.openingBalance + sum(actuals.filter((t) => t.type === 'savings' && t.bucketId === id).map((t) => t.amount))
  }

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
              {formatMoney(loan.repayment)}/{PER[loan.repaymentFrequency]}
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
            sub={loan.balanceAsOf < today ? `Estimated · last updated ${formatDate(loan.balanceAsOf)}` : 'As of today'}
          />
          <Stat label="Offset" value={<Money cents={s.offset} />} sub={`+${formatMoney(view.offsetPerMonth, { cents: false })}/month planned`} />
          <Stat
            label="Net debt"
            value={<Money cents={s.netDebt} />}
            sub={s.lvr !== null ? `LVR ${formatPct(s.lvr, 1)} of property value` : 'Balance minus offset'}
          />
          <Stat
            label="This month"
            value={<Money cents={s.interestPerMonth} />}
            sub={
              <>
                interest · {formatMoney(s.principalPerMonth, { cents: false })} principal of {formatMoney(s.repaymentPerMonth, { cents: false })}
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
            value={s.payoffDate ? formatDate(s.payoffDate).replace(/^\d+ /, '') : 'Never (interest only)'}
            sub={s.periodsSaved ? <span className="pos">{years(s.periodsSaved, ppy)} sooner thanks to the offset</span> : `in ${years(s.withOffset.payoffPeriods, ppy)}`}
          />
        </div>
        {s.repaymentToKeepTerm !== null && s.repaymentToKeepTerm < loan.repayment && loan.termEndDate && (
          <div style={{ marginTop: 12 }}>
            <Alert kind="info">
              💡 With your offset you could repay <strong>{formatMoney(s.repaymentToKeepTerm)}</strong> per {PER[loan.repaymentFrequency]} (
              {formatMoney(loan.repayment - s.repaymentToKeepTerm)} less) and still finish by {formatDate(loan.termEndDate)} – or keep
              repaying {formatMoney(loan.repayment)} and be debt-free {years(s.periodsSaved, ppy)} earlier.
            </Alert>
          </div>
        )}
        {loan.repaymentType === 'interest-only' && (
          <div style={{ marginTop: 12 }}>
            <Alert kind="warn">Interest-only: the balance doesn’t reduce. Projections assume interest only continues.</Alert>
          </div>
        )}
      </Card>

      <div className="grid grid-2">
        <Card title="Balance projection">
          <MortgageProjectionChart withOffset={s.withOffset} withoutOffset={s.withoutOffset} periodsPerYear={ppy} startYear={startYear} />
        </Card>
        <Card title="Interest vs principal per year">
          <InterestPrincipalChart sim={s.withOffset} periodsPerYear={ppy} startYear={startYear} />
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
                      {account.balanceAsOf ? `Balance from ${formatDate(account.balanceAsOf)} + goal savings since` : 'From goals held here'} · tap to
                      update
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
                view.goals.map((g) => (
                  <div key={g.id} className="row" style={{ justifyContent: 'space-between' }}>
                    <span>
                      {bucketIcon(g)} {g.name}
                    </span>
                    <span className="num">
                      <Money cents={goalBalance(g.id)} />{' '}
                      <span className="small pos">
                        saves ≈ {formatMoney(Math.round((goalBalance(g.id) * loan.annualRatePct) / 100 / 12))}/mo
                      </span>
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </Card>

        <Card title="What if…">
          <div className="form-grid">
            <Field label={`Extra repayment per ${PER[loan.repaymentFrequency]}`}>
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
                  <td className="num">{s.payoffDate ? formatDate(s.payoffDate) : '—'}</td>
                  <td className="num">{hasWhatIf && scenario.status.payoffDate ? formatDate(scenario.status.payoffDate) : '—'}</td>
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
      {loans.length === 0 ? (
        <Card>
          <EmptyState title="No loans yet">
            Add your mortgage to track the balance, interest and principal, and see how your offset (and goals held in it) cut interest
            and time off the loan.
          </EmptyState>
        </Card>
      ) : (
        loans.map((l) => <LoanPanel key={l.id} loan={l} />)
      )}
      {adding && <LoanForm onClose={() => setAdding(false)} />}
    </>
  )
}
