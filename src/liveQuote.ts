import { capitalAt } from './capital.ts'
import previous from './data/previousCloses.json' with { type: 'json' }
import { N } from './engine.ts'
import { openingLots, hasIntraday, type Interval } from './intraday.ts'
import { visibleExtremes } from './intradayExtremes.ts'
import { rawPrice, sharesPerLot } from './lots.ts'
import type { Bar, Tape } from './types'

const closes = previous as Record<string, Record<string, number>>

/** Build the provisional daily candle solely from the revealed intraday path.
 * Geometry stays on the tape's adjusted scale. Zero at the open can mean
 * the auction volume is unavailable, so treat it as missing for studies. */
export function formingBar(tape: Tape, completed: number, prices: number[], volume: number, interval?: Interval) {
  const date = tape.bars[N + completed][0]
  const { high, low } = visibleExtremes(tape.symbol, date, prices, interval)
  const bar: Bar = [date, prices[0], high, low, prices.at(-1)!, volume]
  return { bar, pendingVolume: prices.length === 1 && volume === 0 }
}

/** Yuan per chart point (first close = 100). Fix the scale for the session,
 * including ex-dates. Never infer it from the latest rounded intraday tick. */
export function replayPriceUnit(tape: Tape, tradingDay: number) {
  const bar = tape.bars[N - 1 + tradingDay]
  const date = bar[0]
  const base = tape.bars[0][4] / 100
  // During playback only the date and opening print are public.
  if (hasIntraday(tape.symbol, date)) return base * rawPrice(tape.symbol, date, bar[1], bar[1]) / bar[1]
  // Some tapes have no intraday file for the initial, already closed day.
  const close = tradingDay === 0 && closes[tape.symbol]?.[date]
  return close ? base * (close / 100) / bar[4] : undefined
}

/** One-based walk day. Prices are adjusted, volume is in lots, turnover in percent. */
export function liveQuote(tape: Tape, day: number, prices: number[], volumes: number[], settledVolume?: number, interval?: Interval) {
  if (!Number.isInteger(day) || day < 1 || prices.length !== volumes.length + 1) {
    throw Error('分时日期或价量序列不匹配')
  }
  const index = N + day - 1
  const { symbol, bars } = tape
  const date = bars[index][0]
  const price = rawPrice(symbol, date, prices[0], prices.at(-1)!)

  // The first interval already includes the opening print. Sum integer shares
  // before converting back to lots to preserve odd-lot quantities. At
  // settlement the independently sourced daily total supersedes the sum.
  const volume = settledVolume ?? (volumes.length
    ? volumes.reduce((sum, v) => sum + Math.round(v * sharesPerLot), 0) / sharesPerLot
    : openingLots(symbol, date, interval) ?? 0)
  if (!volumes.length && !volume) return { price, volume, turnover: null }

  // Estimate the float using the previous session only. Today's closing
  // capitalization would disclose information unavailable during playback.
  const [yesterday, open, , , close] = bars[index - 1]
  const cap = capitalAt(symbol, yesterday)?.float
  const priorPrice = hasIntraday(symbol, yesterday)
    ? rawPrice(symbol, yesterday, open, close)
    : (closes[symbol]?.[yesterday] ?? 0) / 100
  const floatShares = cap && priorPrice > 0 ? cap * 1e8 / priorPrice : null
  return { price, volume, turnover: floatShares ? volume * sharesPerLot / floatShares * 100 : null }
}
