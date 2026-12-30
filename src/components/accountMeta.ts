import type { Account } from '../domain/schema'

export const ACCOUNT_KIND_LABELS: Record<Account['kind'], string> = {
  everyday: 'Everyday / transaction',
  savings: 'Savings',
  credit: 'Credit card',
  offset: 'Mortgage offset',
  investment: 'Investment',
  'managed-fund': 'Managed fund',
  shares: 'Shares / ETFs',
  cash: 'Cash',
}

export const KIND_ICON: Record<Account['kind'], string> = {
  everyday: '💳',
  savings: '🐷',
  credit: '💳',
  offset: '🏠',
  investment: '📈',
  'managed-fund': '📊',
  shares: '💹',
  cash: '💵',
}

export function accountLabel(a: Account): string {
  return `${KIND_ICON[a.kind]} ${a.name}`
}
