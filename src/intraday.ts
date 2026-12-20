import raw from './data/intraday.json' with { type: 'json' }
import fine from './data/oneMinute.json' with { type: 'json' }
import openings from './data/lotPrices.json' with { type: 'json' }

type Session = [prices: number[], shares: number[], auctionShares?: number]
const snapshot = raw as unknown as Record<string, Record<string, Session>>
type MinuteDay = [openingShares: number, points: string, source?: 'tdx']
const minutes = fine as unknown as Record<string, Record<string, MinuteDay>>
const openFen = openings as Record<string, Record<string, number>>
export type Interval = 1 | 5

export function replayInterval(symbol: string, day: string): Interval {
  return minutes[symbol]?.[day] ? 1 : 5
}

export function openingLots(symbol: string, day: string, interval: Interval = 5) {
  const shares = interval === 1 && minutes[symbol]?.[day]?.[0]
  return shares ? shares / 100 : auctionAt(symbol, day)
}

export type Intraday = { prices: number[]; volumes: number[]; auctionLots?: number }

export function hasIntraday(symbol: string, day: string) {
  return Object.hasOwn(snapshot, symbol) && Object.hasOwn(snapshot[symbol], day)
}

/** Match the auction independently of the later five-minute bars. */
export function auctionAt(symbol: string, day: string): number | undefined {
  const shares = hasIntraday(symbol, day) ? snapshot[symbol][day][2] : undefined
  if (shares !== undefined) return shares / 100
}

/** Five-minute closes match the daily adjusted prices. All volumes are returned in 手. */
export function intradayAt(symbol: string, day: string): Intraday | undefined {
  if (!hasIntraday(symbol, day)) return
  const [prices, shares, auctionShares] = snapshot[symbol][day]
  return {
    prices: prices.slice(),
    volumes: shares.map((volume) => volume / 100),
    ...(auctionShares !== undefined && { auctionLots: auctionShares / 100 }),
  }
}

export function closingTick(interval: Interval = 5) {
  if (interval !== 1 && interval !== 5) throw Error('分时周期无效')
  return 240 / interval
}
// Old all-in fills have no quantity and keep their original return model.
export type Fill = { tick: number; action: 'buy' | 'sell'; lots?: number }
// A missing interval always means a saved five-minute clock, even on
// dates that now have minute data. The unit never changes during a day.
export type Playback = { tick: number; fills: Fill[]; interval?: Interval }

export function minuteTime(tick: number, interval: Interval = 5) {
  const elapsed = tick * interval
  const time = elapsed <= 120 ? 570 + elapsed : 780 + elapsed - 120
  return String(Math.floor(time / 60)).padStart(2, '0') + ':' + String(time % 60).padStart(2, '0')
}

// Only expose the opening print and completed intervals. Both
// chart domains and trading decisions use this same prefix.
export function visibleMinutes(symbol: string, day: string, open: number, tick: number, interval: Interval = 5) {
  if (!hasIntraday(symbol, day) || !Number.isInteger(tick) || tick < 0 || tick > closingTick(interval)) throw Error('分时时点无效')
  if (interval === 1) {
    const series = minutes[symbol]?.[day]
    const opening = openFen[symbol]?.[day]
    if (!series || !opening) throw Error('缺少一分钟行情')
    const prices = [open], volumes: number[] = []
    // Each record is a price difference in fen from the open and the
    // actual share count for that minute. Decode only the visible prefix.
    for (const point of series[1].split(' ', tick)) {
      const colon = point.indexOf(':')
      const price = opening + Number(point.slice(0, colon))
      prices.push(price / opening * open)
      volumes.push(Number(point.slice(colon + 1)) / 100)
    }
    if (volumes.length !== tick) throw Error('一分钟行情不完整')
    return { prices, volumes }
  }
  const [prices, shares] = snapshot[symbol][day]
  return { prices: [open, ...prices.slice(0, tick)], volumes: shares.slice(0, tick).map(n => n / 100) }
}

export function validateTicks(live: Playback, volumes: number[]) {
  const lastTick = closingTick(live.interval)
  if (!Array.isArray(live.fills) || live.fills.length > lastTick) throw Error('分时操作无效')
  let last = -1
  for (const { tick, action } of live.fills) {
    if (!Number.isInteger(tick) || tick < 0 || tick >= lastTick || tick > live.tick ||
        tick <= last || (tick && !(volumes[tick - 1] > 0)) ||
        (action !== 'buy' && action !== 'sell')) throw Error('分时买卖时点无效')
    last = tick
  }
}

export function validateLegacyFills(live: Playback, held: boolean, volumes: number[]) {
  validateTicks(live, volumes)
  for (const [i, fill] of live.fills.entries()) {
    if (fill.lots !== undefined || (held ? fill.action !== 'sell' || i > 0 : fill.action !== 'buy')) {
      throw Error('旧版分时操作与持仓不符')
    }
    held = !held
  }
}
