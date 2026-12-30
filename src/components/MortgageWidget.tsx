import { Link } from 'react-router'
import { formatDate } from '../domain/dates'
import { formatMoney, formatPct } from '../domain/money'
import type { Loan } from '../domain/schema'
import { useBudget } from '../state/budget'
import { useLoanView } from './loanView'
import { Card, Progress } from './ui'

function LoanSummary({ loan }: { loan: Loan }) {
  const { status: s } = useLoanView(loan)
  const covered = s.estimatedBalance > 0 ? Math.min(1, s.offset / s.estimatedBalance) : 0
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>🏠 {loan.name}</strong>
        <span className="muted small">{loan.annualRatePct}% p.a.</span>
      </div>
      <div className="mortgage-mini">
        <div>
          <div className="stat-label">Net debt</div>
          <div className="stat-value">{formatMoney(s.netDebt, { cents: false })}</div>
          <div className="stat-sub">
            {formatMoney(s.estimatedBalance, { cents: false })} − {formatMoney(s.offset, { cents: false })} offset
          </div>
        </div>
        <div>
          <div className="stat-label">Interest this month</div>
          <div className="stat-value">{formatMoney(s.interestPerMonth, { cents: false })}</div>
          <div className="stat-sub pos">Offset saves {formatMoney(s.interestSavedPerMonth, { cents: false })}</div>
        </div>
        <div>
          <div className="stat-label">Debt-free</div>
          <div className="stat-value">{s.payoffDate ? formatDate(s.payoffDate).replace(/^\d+ /, '') : '—'}</div>
          <div className="stat-sub">{s.interestSaved > 0 ? `${formatMoney(s.interestSaved, { cents: false })} interest saved` : ' '}</div>
        </div>
      </div>
      <Progress value={covered} colour="#10b981" />
      <span className="small muted">Offset covers {formatPct(covered)} of the loan</span>
    </div>
  )
}

export function MortgageWidget() {
  const loans = useBudget().household.loans.filter((l) => !l.archived)
  if (loans.length === 0) return null
  return (
    <Card title="Mortgage" actions={<Link to="/mortgage">Details →</Link>}>
      <div className="stack" style={{ gap: 18 }}>
        {loans.map((l) => (
          <LoanSummary key={l.id} loan={l} />
        ))}
      </div>
    </Card>
  )
}
