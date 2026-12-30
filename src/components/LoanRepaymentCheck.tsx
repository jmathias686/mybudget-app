import { useState } from 'react'
import { formatDate, fyLabel, fyRange } from '../domain/dates'
import type { RepaymentGap } from '../domain/loans'
import { useBudget } from '../state/budget'
import { Alert } from './ui'

function GapRow({ gap }: { gap: RepaymentGap }) {
  const b = useBudget()
  const fyStart = fyRange(b.fy, b.household.settings.fyStartMonth).start
  const [from, setFrom] = useState(gap.loan.countRepaymentsFrom && gap.loan.countRepaymentsFrom > fyStart ? gap.loan.countRepaymentsFrom : fyStart)
  const [done, setDone] = useState(false)
  const message =
    gap.countedFrom === null
      ? `${gap.loan.name} repayments aren’t counted as expenses in ${fyLabel(b.fy)}.`
      : gap.countedFrom > gap.expectedFrom
        ? `${gap.loan.name} repayments are only counted from ${formatDate(gap.countedFrom)} in ${fyLabel(b.fy)} – earlier repayments are missing.`
        : `${gap.loan.name} repayments are filed under another category.`
  if (done) return null
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span>
        🏠 <strong>{message}</strong>
      </span>
      <div className="row small">
        <label className="row">
          Count repayments from
          <input className="input" type="date" style={{ width: 'auto' }} value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <button
          className="btn btn-sm btn-primary"
          disabled={b.saving || !from}
          onClick={async () => setDone(await b.repairLoanRepayments(gap.loan.id, from))}
        >
          Fix repayments
        </button>
        <span className="muted">Use the start of the year, or the settlement date if the loan started later.</span>
      </div>
    </div>
  )
}

/** Banner for loans whose repayments aren't fully counted as expenses this financial year. */
export function LoanRepaymentCheck() {
  const { repaymentGaps } = useBudget()
  if (repaymentGaps.length === 0) return null
  return (
    <Alert kind="warn">
      <div className="stack" style={{ gap: 10 }}>
        {repaymentGaps.map((g) => (
          <GapRow key={g.loan.id} gap={g} />
        ))}
      </div>
    </Alert>
  )
}
