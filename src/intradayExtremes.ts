import snapshot from './data/intradayExtremes.json' with { type: 'json' }
import openings from './data/lotPrices.json' with { type: 'json' }
import type { Interval } from './intraday'

const records = snapshot as Record<string, Record<string, Record<number, number>>>
const openFen = openings as Record<string, Record<string, number>>

/** The 1-minute source reports prints, not wicks. Fold the exact high/low
 * of each 5-minute bar into the range only after that bar has finished. */
export function visibleExtremes(symbol: string, date: string, prices: number[], interval: Interval = 5) {
  const open = prices[0]
  if (!open) throw Error('缺少已揭晓的开盘价')
  if (prices.length === 1) return { high: open, low: open }

  const high = Math.max(...prices)
  const low = Math.min(...prices)
  const updates = records[symbol]?.[date]
  const opening = openFen[symbol]?.[date]
  if (!updates || !Number.isSafeInteger(opening) || opening <= 0) return { high, low }

  // Direct tick lookup keeps future prices out of the current range. A single
  // interval may set both a new high (+tick) and a new low (-tick).
  let upper = opening, lower = opening
  const completed = Math.floor((prices.length - 1) * interval / 5)
  for (let tick = 1; tick <= completed; tick++) {
    upper = updates[tick] ?? upper
    lower = updates[-tick] ?? lower
  }
  // Compare in whole fen before conversion. Keep an existing adjusted quote
  // for a tie so rounding the session scale cannot create a spurious wick.
  return {
    high: upper > Math.round(high / open * opening) ? upper / opening * open : high,
    low: lower < Math.round(low / open * opening) ? lower / opening * open : low,
  }
}
