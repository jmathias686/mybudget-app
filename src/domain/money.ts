import type { Cents } from './schema'

export function toCents(dollars: number): Cents {
  return Math.round(dollars * 100)
}

export function toDollars(c: Cents): number {
  return c / 100
}

/** Parses user input such as "1,234.5", "$20" or "-3" into cents. Returns null when invalid. */
export function parseMoney(input: string): Cents | null {
  const cleaned = input.replace(/[\s,$]/g, '')
  if (!/^-?\d*(\.\d{0,2})?$/.test(cleaned) || cleaned === '' || cleaned === '-' || cleaned === '.') return null
  return toCents(Number(cleaned))
}

export function sum(values: Iterable<number>): number {
  let total = 0
  for (const v of values) total += v
  return total
}

const formatters = new Map<string, Intl.NumberFormat>()

export function formatMoney(
  c: Cents,
  opts: { currency?: string; locale?: string; cents?: boolean; signed?: boolean } = {},
): string {
  const { currency = 'AUD', locale = 'en-AU', cents = true, signed = false } = opts
  const key = `${locale}|${currency}|${cents}|${signed}`
  let fmt = formatters.get(key)
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: cents ? 2 : 0,
      maximumFractionDigits: cents ? 2 : 0,
      signDisplay: signed ? 'exceptZero' : 'auto',
    })
    formatters.set(key, fmt)
  }
  return fmt.format(c / 100)
}

/** Compact axis labels: $1.2k, $15k, $1.1m */
export function formatMoneyShort(c: Cents): string {
  const d = c / 100
  const abs = Math.abs(d)
  const sign = d < 0 ? '-' : ''
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}m`
  if (abs >= 10_000) return `${sign}$${Math.round(abs / 1000)}k`
  if (abs >= 1_000) return `${sign}$${(abs / 1000).toFixed(1)}k`
  return `${sign}$${Math.round(abs)}`
}

export function formatPct(ratio: number | null | undefined, digits = 0): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '–'
  return `${(ratio * 100).toFixed(digits)}%`
}
