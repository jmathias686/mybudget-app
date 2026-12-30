import type { ISODate, YearMonth } from './schema'

const DAY_MS = 86_400_000

export function parseISO(date: ISODate): { y: number; m: number; d: number } {
  const [y, m, d] = date.split('-').map(Number)
  return { y, m, d }
}

const pad = (n: number) => String(n).padStart(2, '0')

export function toISO(y: number, m: number, d: number): ISODate {
  return `${y}-${pad(m)}-${pad(d)}`
}

/** Whole days since 1970-01-01 (UTC based, so no DST/time-zone drift). */
export function dayNumber(date: ISODate): number {
  const { y, m, d } = parseISO(date)
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS)
}

export function fromDayNumber(n: number): ISODate {
  const dt = new Date(n * DAY_MS)
  return toISO(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate())
}

export function addDays(date: ISODate, days: number): ISODate {
  return fromDayNumber(dayNumber(date) + days)
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** Adds months keeping `anchorDay` (default: the date's day), clamped to the month's length (31 Jan + 1 → 28/29 Feb). */
export function addMonthsClamped(date: ISODate, months: number, anchorDay?: number): ISODate {
  const { y, m, d } = parseISO(date)
  const total = y * 12 + (m - 1) + months
  const ny = Math.floor(total / 12)
  const nm = (total % 12) + 1
  return toISO(ny, nm, Math.min(anchorDay ?? d, daysInMonth(ny, nm)))
}

export function monthOf(date: ISODate): YearMonth {
  return date.slice(0, 7)
}

export function monthStart(month: YearMonth): ISODate {
  return `${month}-01`
}

export function monthEnd(month: YearMonth): ISODate {
  const [y, m] = month.split('-').map(Number)
  return toISO(y, m, daysInMonth(y, m))
}

export function addMonthsYM(month: YearMonth, n: number): YearMonth {
  return monthOf(addMonthsClamped(monthStart(month), n))
}

/** Financial year identified by the calendar year it ends in (FY2027 = Jul 2026 – Jun 2027 when it starts in July). */
export function fyOf(date: ISODate, fyStartMonth: number): number {
  const { y, m } = parseISO(date)
  if (fyStartMonth === 1) return y
  return m >= fyStartMonth ? y + 1 : y
}

export function fyMonths(fy: number, fyStartMonth: number): YearMonth[] {
  const first = fyStartMonth === 1 ? `${fy}-01` : `${fy - 1}-${pad(fyStartMonth)}`
  return Array.from({ length: 12 }, (_, i) => addMonthsYM(first, i))
}

export function fyRange(fy: number, fyStartMonth: number): { start: ISODate; end: ISODate } {
  const months = fyMonths(fy, fyStartMonth)
  return { start: monthStart(months[0]), end: monthEnd(months[11]) }
}

export function fyLabel(fy: number): string {
  return `FY${String(fy % 100).padStart(2, '0')}`
}

export function todayISO(now: Date = new Date()): ISODate {
  return toISO(now.getFullYear(), now.getMonth() + 1, now.getDate())
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

export function monthLabel(month: YearMonth, style: 'short' | 'long' | 'short-year' = 'short'): string {
  const [y, m] = month.split('-').map(Number)
  if (style === 'long') return `${MONTHS_LONG[m - 1]} ${y}`
  if (style === 'short-year') return `${MONTHS_SHORT[m - 1]} ${String(y).slice(2)}`
  return MONTHS_SHORT[m - 1]
}

export function formatDate(date: ISODate): string {
  const { y, m, d } = parseISO(date)
  return `${d} ${MONTHS_SHORT[m - 1]} ${y}`
}
