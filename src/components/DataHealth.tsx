import { Link, useNavigate } from 'react-router'
import type { HealthIssue } from '../domain/health'
import { useBudget } from '../state/budget'
import { fixLines } from './loanView'
import { Alert, Card, EmptyState } from './ui'

function IssueItem({ issue }: { issue: HealthIssue }) {
  const b = useBudget()
  const navigate = useNavigate()
  const preview = issue.loanIssue ? fixLines(issue.loanIssue) : []
  return (
    <div className="health-item">
      <div className="stack" style={{ gap: 4 }}>
        <strong>{issue.title}</strong>
        {preview.length > 0 ? (
          <ul className="fix-preview small">
            {preview.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        ) : (
          <span className="small muted">{issue.detail}</span>
        )}
      </div>
      <div className="row">
        {issue.open && (
          <button className="btn btn-sm" onClick={() => navigate(`${issue.open!.to}?q=${encodeURIComponent(issue.open!.q)}`)}>
            Open
          </button>
        )}
        {issue.fix && (
          <button
            className="btn btn-sm btn-primary"
            disabled={b.saving}
            onClick={() => {
              if (issue.fix!.confirm && !confirm(issue.fix!.confirm)) return
              void b.applyHealthFix(issue.fix!.action)
            }}
          >
            {issue.fix.label}
          </button>
        )}
      </div>
    </div>
  )
}

/** Settings → Data health: everything the app can spot that's off in the data, with one-tap fixes. */
export function DataHealthCard() {
  const { health } = useBudget()
  const areas = [...new Set(health.map((i) => i.area))]
  return (
    <Card title={`Data health${health.length ? ` · ${health.length} to check` : ''}`}>
      {health.length === 0 ? (
        <EmptyState title="All good">No double-counted items, missing links or leftover edits found.</EmptyState>
      ) : (
        <div className="stack" style={{ gap: 14 }}>
          <p className="small muted" style={{ margin: 0 }}>
            Each fix shows what it changes first. Nothing is changed until you tap it.
          </p>
          {areas.map((area) => (
            <div key={area} className="stack" style={{ gap: 8 }}>
              <div className="tx-day">{area}</div>
              {health
                .filter((i) => i.area === area)
                .map((i) => (
                  <IssueItem key={i.key} issue={i} />
                ))}
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

/** Dashboard notice when there's something to tidy up (loan issues for this year have their own banner). */
export function DataHealthNotice() {
  const b = useBudget()
  const others = b.health.filter((i) => !(i.loanIssue && b.repaymentIssues.some((r) => r.loan.id === i.loanIssue!.loan.id) && i.key.startsWith(`loan:${b.fy}:`)))
  if (others.length === 0) return null
  return (
    <Alert kind="info">
      🩺 {others.length} thing{others.length === 1 ? '' : 's'} in your data to check, e.g. {others[0].title} –{' '}
      <Link to="/settings">review in Settings → Data health</Link>
    </Alert>
  )
}
