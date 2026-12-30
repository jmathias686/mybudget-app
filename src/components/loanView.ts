import { useMemo } from 'react'
import { accountMoney, goalBalance } from '../domain/accounts'
import { loanStatus, offsetBalance, plannedMonthlyInto, type WhatIf } from '../domain/mortgage'
import type { Loan } from '../domain/schema'
import { useBudget } from '../state/budget'

/** Everything the UI needs about a loan: offset accounts & goals, and the projected status. */
export function useLoanView(loan: Loan, whatIf?: WhatIf) {
  const b = useBudget()
  const { household, allActuals, actuals, today, plan, months } = b
  return useMemo(() => {
    const offsets = household.accounts
      .filter((a) => loan.offsetAccountIds.includes(a.id))
      .map((account) => ({ account, balance: accountMoney(account, household, allActuals, today) }))
    const offset = offsetBalance(loan, household, allActuals, today)
    const offsetPerMonth = plannedMonthlyInto(loan.offsetAccountIds, household, plan, months)
    const goals = household.buckets
      .filter((g) => g.accountId && loan.offsetAccountIds.includes(g.accountId) && !g.archived)
      .map((g) => ({ goal: g, balance: goalBalance(g, actuals) }))
    return { offsets, offset, offsetPerMonth, goals, status: loanStatus(loan, offset, offsetPerMonth, today, whatIf) }
  }, [loan, whatIf, household, allActuals, actuals, today, plan, months])
}
