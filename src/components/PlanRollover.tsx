import { fyLabel } from '../domain/dates'
import { formatMoney } from '../domain/money'
import { FREQUENCY_LABELS } from '../domain/recurrence'
import { SERIES_LABEL, seriesAmount, seriesName } from '../domain/scheduled'
import { useBudget } from '../state/budget'
import { Alert, Card, EmptyState } from './ui'

/**
 * Series only generate occurrences inside their own financial year. When last year's series continue past 30 June,
 * offer to bring them into this year's plan (or start the plan from them).
 */
export function PlanRollover() {
  const b = useBudget()
  const { ongoing, plan, household } = b
  const isEmpty = plan.incomes.length + plan.recurring.length + plan.allocations.length + (plan.transfers?.length ?? 0) === 0
  if (ongoing.length === 0) {
    if (!isEmpty) return null
    return (
      <Card>
        <EmptyState title={`No plan for ${fyLabel(b.fy)} yet`}>
          Add regular income, bills, savings and transfers with “+ Add → Repeats”, or on the Plan page.
        </EmptyState>
      </Card>
    )
  }
  const names = ongoing.slice(0, 4).map(({ kind, item }) => seriesName(kind, item, household))
  return (
    <Alert kind="warn">
      <div className="stack" style={{ gap: 8 }}>
        <span>
          <strong>
            {ongoing.length} regular item{ongoing.length === 1 ? '' : 's'} from {fyLabel(b.fy - 1)}
          </strong>{' '}
          continue{ongoing.length === 1 ? 's' : ''} into {fyLabel(b.fy)} but {ongoing.length === 1 ? 'isn’t' : 'aren’t'} in this year’s plan, so{' '}
          {ongoing.length === 1 ? 'it isn’t' : 'they aren’t'} being counted: {names.join(', ')}
          {ongoing.length > 4 ? '…' : ''} ({[...new Set(ongoing.map((o) => SERIES_LABEL[o.kind].toLowerCase()))].join(', ')}).
        </span>
        <details className="small">
          <summary>See everything that will come across</summary>
          <ul className="fix-preview">
            {ongoing.map(({ kind, item }) => (
              <li key={`${kind}:${item.id}`}>
                {seriesName(kind, item, household)} · {SERIES_LABEL[kind].toLowerCase()} · {formatMoney(seriesAmount(kind, item))}{' '}
                {FREQUENCY_LABELS[item.schedule.frequency].toLowerCase()}
              </li>
            ))}
          </ul>
        </details>
        <div>
          <button className="btn btn-primary btn-sm" disabled={b.saving} onClick={() => b.carryOverPrevious()}>
            Bring {ongoing.length === 1 ? 'it' : 'them'} into {fyLabel(b.fy)}
          </button>
        </div>
      </div>
    </Alert>
  )
}
