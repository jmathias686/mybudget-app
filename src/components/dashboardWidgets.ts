export const WIDGET_TITLES = {
  accounts: 'Accounts',
  savings: 'Total savings',
  budgets: 'Category budgets',
  mortgage: 'Mortgage',
  projected: 'Projected vs actual',
  spending: 'Where the money goes',
  planned: 'Planned use of income',
  trajectory: 'Savings trajectory',
  whopays: 'Who pays',
  upcoming: 'Next 14 days',
} as const
export type WidgetId = keyof typeof WIDGET_TITLES
export const DEFAULT_ORDER = Object.keys(WIDGET_TITLES) as WidgetId[]
/** Widgets that span the full width. */
export const WIDE = new Set<string>(['projected', 'upcoming'])

/** Saved order first (ignoring unknown ids), then any widgets added since in their default position. */
export function normaliseOrder(order: string[]): WidgetId[] {
  const known = order.filter((id): id is WidgetId => id in WIDGET_TITLES)
  return [...known, ...DEFAULT_ORDER.filter((id) => !known.includes(id))]
}

