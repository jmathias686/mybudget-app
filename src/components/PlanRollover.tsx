import { fyLabel } from '../domain/dates'
import { useBudget } from '../state/budget'
import { Card, EmptyState } from './ui'

/** Shown when the selected FY has no plan: offers to start from the previous year's series. */
export function PlanRollover() {
  const b = useBudget()
  const previous = b.plans[b.fy - 1]
  const hasPrevious = !!previous && previous.incomes.length + previous.recurring.length + previous.allocations.length > 0
  return (
    <Card>
      <EmptyState title={`No plan for ${fyLabel(b.fy)} yet`}>
        {hasPrevious ? (
          <div className="stack" style={{ alignItems: 'center', marginTop: 8 }}>
            <span>Copy your regular income, bills and savings from {fyLabel(b.fy - 1)} and adjust from there.</span>
            <button className="btn btn-primary" disabled={b.saving} onClick={() => b.copyPreviousPlan()}>
              Start {fyLabel(b.fy)} from {fyLabel(b.fy - 1)}
            </button>
          </div>
        ) : (
          <>Add regular income, bills and savings with “+ Add → Repeats”, or on the Plan page.</>
        )}
      </EmptyState>
    </Card>
  )
}
