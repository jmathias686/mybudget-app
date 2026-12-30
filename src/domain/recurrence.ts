import { addMonthsClamped, dayNumber, fromDayNumber, monthEnd, monthStart, parseISO } from './dates'
import type { Cents, Frequency, ISODate, OccurrenceException, Schedule, YearMonth } from './schema'

type Step = { unit: 'day' | 'month'; n: number }

const STEPS: Record<Exclude<Frequency, 'once'>, Step> = {
  weekly: { unit: 'day', n: 7 },
  fortnightly: { unit: 'day', n: 14 },
  'four-weekly': { unit: 'day', n: 28 },
  monthly: { unit: 'month', n: 1 },
  quarterly: { unit: 'month', n: 3 },
  'half-yearly': { unit: 'month', n: 6 },
  annually: { unit: 'month', n: 12 },
}

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  once: 'Once',
  weekly: 'Weekly',
  fortnightly: 'Fortnightly',
  'four-weekly': 'Every 4 weeks',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  'half-yearly': 'Half-yearly',
  annually: 'Annually',
}

const PER_YEAR: Record<Frequency, number> = {
  once: 1,
  weekly: 52,
  fortnightly: 26,
  'four-weekly': 13,
  monthly: 12,
  quarterly: 4,
  'half-yearly': 2,
  annually: 1,
}

/** Nominal annual amount (e.g. fortnightly × 26), as used by the spreadsheet's "Annual Rent". */
export function annualise(amount: Cents, frequency: Frequency): Cents {
  return amount * PER_YEAR[frequency]
}

/** All dates in [from, to] (inclusive) on which the schedule occurs. */
export function occurrences(schedule: Schedule, from: ISODate, to: ISODate): ISODate[] {
  const { frequency, startDate, endDate } = schedule
  const lo = from > startDate ? from : startDate
  const hi = endDate && endDate < to ? endDate : to
  if (lo > hi) return []

  if (frequency === 'once') return startDate >= from && startDate <= hi ? [startDate] : []

  const step = STEPS[frequency]
  const out: ISODate[] = []

  if (step.unit === 'day') {
    const start = dayNumber(startDate)
    const loN = dayNumber(lo)
    const hiN = dayNumber(hi)
    const k0 = Math.max(0, Math.ceil((loN - start) / step.n))
    for (let d = start + k0 * step.n; d <= hiN; d += step.n) out.push(fromDayNumber(d))
    return out
  }

  const s = parseISO(startDate)
  const l = parseISO(lo)
  const monthsDiff = (l.y - s.y) * 12 + (l.m - s.m)
  const k0 = Math.max(0, Math.floor(monthsDiff / step.n) - 1)
  for (let k = k0; ; k++) {
    const date = addMonthsClamped(startDate, k * step.n, s.d)
    if (date > hi) break
    if (date >= lo) out.push(date)
  }
  return out
}

export function countInMonth(schedule: Schedule, month: YearMonth): number {
  return occurrences(schedule, monthStart(month), monthEnd(month)).length
}

export interface PlannedLine {
  amount: Cents
  schedule: Schedule
  overrides?: Record<string, Cents>
  exceptions?: Record<string, OccurrenceException>
}

export interface EffectiveOccurrence {
  /** Scheduled date – the stable identity of the occurrence. */
  originalDate: ISODate
  /** Date after any move. */
  date: ISODate
  amount: Cents
  skipped: boolean
  exception?: OccurrenceException
}

/** Occurrences whose effective (possibly moved) date is within [from, to], with per-occurrence exceptions applied. */
export function effectiveOccurrences(
  line: PlannedLine,
  from: ISODate,
  to: ISODate,
  { includeSkipped = false }: { includeSkipped?: boolean } = {},
): EffectiveOccurrence[] {
  const originals = new Set(occurrences(line.schedule, from, to))
  for (const [key, ex] of Object.entries(line.exceptions ?? {})) {
    if (ex.date && ex.date >= from && ex.date <= to) originals.add(key)
  }
  const out: EffectiveOccurrence[] = []
  for (const originalDate of originals) {
    const ex = line.exceptions?.[originalDate]
    const date = ex?.date ?? originalDate
    if (date < from || date > to) continue
    const skipped = ex?.skip === true
    if (skipped && !includeSkipped) continue
    out.push({ originalDate, date, amount: ex?.amount ?? line.amount, skipped, exception: ex })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

/** Planned amount for a month: a month override wins, otherwise the sum of its (exception-adjusted) occurrences. */
export function amountInMonth(line: PlannedLine, month: YearMonth): Cents {
  const override = line.overrides?.[month]
  if (override !== undefined) return override
  return effectiveOccurrences(line, monthStart(month), monthEnd(month)).reduce((s, o) => s + o.amount, 0)
}

/** First occurrence on or after `date` (looks ahead up to ~2 years). */
export function nextOccurrence(schedule: Schedule, date: ISODate): ISODate | null {
  const horizon = addMonthsClamped(date, 24)
  const [first] = occurrences(schedule, date, horizon)
  return first ?? null
}
