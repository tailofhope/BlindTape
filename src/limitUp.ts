import type { Bar, Tape } from './types'

// The deck has adjusted prices rounded to four decimals, but no exchange flags.
// Require a traded close at the high and a plausible regular-session price cap.
export function estimatedLimitUp(
  { kind, board }: Pick<Tape, 'kind' | 'board'>,
  [date, open, high, low, close, volume]: Bar,
  prev: number,
) {
  if (kind !== 'stock' || board === 'index' || volume <= 0 || close !== high || !(prev > 0)) return false
  const twenty = board === 'star' || (board === 'chinext' && date >= '2020-08-24')
  const percent = board === 'bse' ? 30 : twenty ? 20 : 10
  if (Math.abs((close / prev - 1) * 100 - percent) > 0.2) return false

  const limitCents = (cents: number) => {
    const target = (cents * (100 + percent)) / 100
    return board === 'bse' ? Math.floor(target) : Math.round(target)
  }
  // Prefer the original tick when there is no evidence of adjustment.
  const prices = [prev, close, open, low]
  if (prices.every((p) => Math.round(p * 100) / 100 === p))
    return limitCents(Math.round(prev * 100)) === Math.round(close * 100)

  // A near miss can also finish at the high. Check if one adjusted tick size
  // explains both yesterday's close in cents and today's capped OHLC prices.
  // The deck uses multiplicative adjustment factors of at least one.
  const error = 0.00005
  const maxCents = Math.floor((prev + error) * 100)
  for (let cents = 1; cents <= maxCents; cents++) {
    const cap = limitCents(cents)
    if (Math.abs(prev * cap - close * cents) > error * (cap + cents)) continue
    const ticks = [cents, cap, Math.round((open * cents) / prev), Math.round((low * cents) / prev)]
    const lower = Math.max(...prices.map((p, i) => (p - error) / ticks[i]))
    const upper = Math.min(...prices.map((p, i) => (p + error) / ticks[i]))
    if (lower <= upper) return true
  }
  return false
}
