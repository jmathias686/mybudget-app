import { useMemo } from 'react'
import { accountMoney, goalBalance } from '../domain/accounts'
import { formatDate } from '../domain/dates'
import { summariseChange, type CountedRepayment, type RepaymentIssue } from '../domain/loans'
import { formatMoney } from '../domain/money'
import { loanStatus, offsetBalance, plannedMonthlyInto, type WhatIf } from '../domain/mortgage'
import type { Loan } from '../domain/schema'
import { useBudget } from '../state/budget'

/** Everything the UI needs about a loan: offset accounts & goals, and the projected status. */
export function useLoanView(loan: Loan, whatIf?: WhatIf) {
  const b = useBudget()
  const { household, allActuals, actuals, today, plan, months, balances } = b
  return useMemo(() => {
    const offsets = household.accounts
      .filter((a) => loan.offsetAccountIds.includes(a.id))
      .map((account) => ({ account, balance: balances.get(account.id) ?? accountMoney(account, household, allActuals, today) }))
    const offset = offsetBalance(loan, household, allActuals, today)
    const offsetPerMonth = plannedMonthlyInto(loan.offsetAccountIds, household, plan, months)
    const goals = household.buckets
      .filter((g) => g.accountId && loan.offsetAccountIds.includes(g.accountId) && !g.archived)
      .map((g) => ({ goal: g, balance: goalBalance(g, actuals) }))
    return { offsets, offset, offsetPerMonth, goals, status: loanStatus(loan, offset, offsetPerMonth, today, whatIf) }
  }, [loan, whatIf, household, allActuals, actuals, today, plan, months, balances])
}

const total = (l: CountedRepayment[]) => l.reduce((s, r) => s + r.amount, 0)
const span = (l: CountedRepayment[]) =>
  l.length === 1 ? `on ${formatDate(l[0].date)}` : `from ${formatDate(l[0].date)} to ${formatDate(l[l.length - 1].date)}`
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Plain-English lines describing what a repayment fix (or saving a loan) changes. */
export function fixLines(issue: RepaymentIssue): string[] {
  const s = summariseChange(issue)
  return [
    s.duplicates.length > 0 && `${plural(s.duplicates.length, 'repayment')} counted twice ${span(s.duplicates)} – removes ${formatMoney(total(s.duplicates), { cents: false })}`,
    s.missing.length > 0 && `${plural(s.missing.length, 'repayment')} not counted ${span(s.missing)} – adds ${formatMoney(total(s.missing), { cents: false })}`,
    s.moved.length > 0 && `${plural(s.moved.length, 'upcoming repayment')} move to the loan’s repayment date (next on ${formatDate(s.moved[0].to)})`,
    s.beforeFrom.length > 0 && `${plural(s.beforeFrom.length, 'repayment')} before ${formatDate(issue.from)} stop counting – removes ${formatMoney(total(s.beforeFrom), { cents: false })}`,
    issue.merged.length > 0 && `Merges ${issue.merged.map((r) => `“${r.name}”`).join(', ')} into the loan’s repayments`,
    issue.wrongCategory && 'Files every repayment under Mortgage repayments',
  ].filter((x): x is string => !!x)
}
