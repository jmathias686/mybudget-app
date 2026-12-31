import { useMemo, useState } from 'react'
import { formatDate, fyLabel } from '../domain/dates'
import { repaymentIssues, type RepaymentIssue } from '../domain/loans'
import { useBudget } from '../state/budget'
import { fixLines } from './loanView'
import { Alert } from './ui'

function IssueRow({ issue }: { issue: RepaymentIssue }) {
  const b = useBudget()
  const [from, setFrom] = useState(issue.from)
  const [showDates, setShowDates] = useState(false)
  const preview = useMemo(
    () =>
      from === issue.from || !from
        ? issue
        : (repaymentIssues(b.household, b.plans, b.plan, b.range, b.today, { [issue.loan.id]: from }).find((i) => i.loan.id === issue.loan.id) ??
          null),
    [from, issue, b.household, b.plans, b.plan, b.range, b.today],
  )
  const lines = preview ? fixLines(preview) : []

  return (
    <div className="stack" style={{ gap: 6 }}>
      <strong>
        🏠 {issue.loan.name}: repayments need fixing in {fyLabel(b.fy)}
      </strong>
      {preview ? (
        <ul className="fix-preview">
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : (
        <span className="small">Nothing to change when counting from {formatDate(from)}.</span>
      )}
      {showDates && preview && (
        <div className="small fix-dates">
          {preview.change.removed.length > 0 && <div>Stops counting: {preview.change.removed.map((r) => formatDate(r.date)).join(', ')}</div>}
          {preview.change.added.length > 0 && <div>Starts counting: {preview.change.added.map((r) => formatDate(r.date)).join(', ')}</div>}
        </div>
      )}
      <div className="row small">
        <label className="row">
          Count repayments from
          <input className="input" type="date" style={{ width: 'auto' }} value={from} min={b.range.start} max={b.range.end} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <button className="btn btn-sm btn-primary" disabled={b.saving || !from || !preview} onClick={() => b.repairLoanRepayments(issue.loan.id, from)}>
          Fix repayments
        </button>
        {preview && (preview.change.added.length > 0 || preview.change.removed.length > 0) && (
          <button className="btn btn-sm btn-ghost" onClick={() => setShowDates((v) => !v)}>
            {showDates ? 'Hide dates' : 'Show dates'}
          </button>
        )}
      </div>
      <span className="small muted">
        Count from the start of the year, or the settlement date if the loan started later. Past repayments you skipped or edited are kept.
      </span>
    </div>
  )
}

/** Banner for loans whose counted repayments need fixing this financial year, with a preview of the fix. */
export function LoanRepaymentCheck() {
  const { repaymentIssues: issues } = useBudget()
  if (issues.length === 0) return null
  return (
    <Alert kind="warn">
      <div className="stack" style={{ gap: 14 }}>
        {issues.map((i) => (
          <IssueRow key={i.loan.id} issue={i} />
        ))}
      </div>
    </Alert>
  )
}
