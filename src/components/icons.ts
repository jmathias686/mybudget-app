import type { Bucket, Category } from '../domain/schema'

const CATEGORY_EMOJI: Record<string, string> = {
  'cat-mortgage': '🏦',
  'cat-rent': '🏠',
  'cat-car': '🚗',
  'cat-medical': '💊',
  'cat-home': '🛠️',
  'cat-commute': '🚆',
  'cat-rideshare': '🚕',
  'cat-fuel': '⛽',
  'cat-car-maintenance': '🔧',
  'cat-car-insurance': '🚗',
  'cat-ctp': '🛡️',
  'cat-car-rego': '📋',
  'cat-subscriptions': '📺',
  'cat-fitness': '🏋️',
  'cat-entertainment': '🎬',
  'cat-groceries': '🛒',
  'cat-eating-out': '🍽️',
  'cat-clothing': '👕',
  'cat-phone': '📱',
  'cat-internet': '🌐',
  'cat-electricity': '⚡',
  'cat-water': '💧',
  'cat-health-insurance': '🩺',
  'cat-student-loan': '🎓',
  'cat-large': '📦',
  'cat-investment-fees': '📈',
  'cat-gifts': '🎁',
  'cat-misc': '🧾',
  'cat-salary': '💼',
  'cat-bonus': '🎉',
  'cat-interest': '🏦',
  'cat-other-income': '💵',
}

const GROUP_EMOJI: Record<string, string> = {
  Housing: '🏠',
  Travel: '🚗',
  Lifestyle: '🛍️',
  Health: '🩺',
  'Utilities & Debt': '💡',
  Other: '🧾',
  Income: '💵',
}

export function categoryIcon(cat?: Category): string {
  if (!cat) return '🧾'
  if (cat.icon) return cat.icon
  return CATEGORY_EMOJI[cat.id] ?? GROUP_EMOJI[cat.group] ?? '🧾'
}

const BUCKET_EMOJI: Record<string, string> = {
  'b-emergency': '🛟',
  'b-home': '🏡',
  'b-travel': '✈️',
  'b-investments': '📈',
}

export function bucketIcon(bucket?: Bucket): string {
  if (!bucket) return '🏦'
  return BUCKET_EMOJI[bucket.id] ?? (bucket.kind === 'investment' ? '📈' : bucket.kind === 'spending' ? '👛' : '🏦')
}
