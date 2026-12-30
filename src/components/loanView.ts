import { useMemo } from 'react'
import { sum } from '../domain/money'
import { accountBalance, loanStatus, plannedMonthlyInto, type WhatIf } from '../domain/mortgage'
import type { Loan } from '../domain/schema'
import { useBudget } from '../state/budget'

/** Everything the UI needs about a loan: offset accounts & goals, and the projected status. */
export function useLoanView(loan: Loan, whatIf?: WhatIf) {
  const b = useBudget()
  const { household, allActuals, today, plan, months } = b
  return useMemo(() => {
    const offsets = household.accounts
      .filter((a) => loan.offsetAccountIds.includes(a.id))
      .map((account) => ({ account, balance: accountBalance(account, household, allActuals, today) }))
    const offset = sum(offsets.map((o) => o.balance))
    const offsetPerMonth = plannedMonthlyInto(loan.offsetAccountIds, household, plan, months)
    const goals = household.buckets.filter((g) => g.accountId && loan.offsetAccountIds.includes(g.accountId) && !g.archived)
    return { offsets, offset, offsetPerMonth, goals, status: loanStatus(loan, offset, offsetPerMonth, today, whatIf) }
  }, [loan, whatIf, household, allActuals, today, plan, months])
}
