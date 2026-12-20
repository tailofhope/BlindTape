import { N, anonymize, indicators, movingAverage } from './engine.ts'
import { estimatedLimitUp } from './limitUp.ts'
import { amountMA5, marketRows } from './market.ts'
import type { Bar, Tape } from './types'

export const deltaPct = (value: number, prior: number) => (value / prior - 1) * 100

export function formatLots(v: number | null, intraday = false) {
  if (v === null) return '—'
  if (v >= 1e8) return (v / 1e8).toFixed(2) + ' 亿手'
  if (v >= 1e4) return (v / 1e4).toFixed(intraday || v < 1e5 ? 2 : 1) + ' 万手'
  return v.toLocaleString('zh-CN') + ' 手'
}

// Derive the whole chart from the visible prefix. Its geometry, overlays and
// cursor readouts must never depend on the answer while training.
export function quotes(tape: Tape, reveal: number, current?: { bar: Bar; pendingVolume: boolean }) {
  const visible = tape.bars.slice(0, N + reveal)
  const completed = visible.length
  if (current) visible.push(current.bar)
  const bars = anonymize(visible)
  const warmup = tape.warmup.map((v) => (v / visible[0][4]) * 100)
  const prices = bars.map((b) => b[4])
  const history = [...warmup, ...prices]
  const ma = [5, 10, 20, 60].map((n) => ({ n, values: movingAverage(history, n).slice(warmup.length) }))
  const raw = indicators(history)
  const dif = raw.dif.slice(warmup.length),
    dea = raw.dea.slice(warmup.length)
  const macd = raw.macd.slice(warmup.length),
    rsi = raw.rsi.slice(warmup.length)
  const volume: (number | null)[] = visible.map((b) => b[5])
  if (current?.pendingVolume) volume[completed] = null
  const previousVolume = tape.warmupVolume ?? []
  const volumeWithPrior = [...previousVolume, ...volume.map(v => v ?? 0)]
  const avg5 = movingAverage(volumeWithPrior, 5)
  const vol5 = avg5.slice(previousVolume.length)
  if (current?.pendingVolume) vol5[completed] = null
  // Only the stock has a live path. Keep index closes, amounts and their
  // moving averages on the last completed session, even at a pinned cursor.
  const marketWithPrior = marketRows(tape, completed, 5)
  const market = marketWithPrior.slice(-completed)
  const marketAmount = market.map((b) => b.amount)
  const market5 = market.map((_, i) => amountMA5(visible[i][0]))
  const sessions = bars.map((bar, i) => {
    const prev = history[i + warmup.length - 1]
    const marketIndex = Math.min(i, completed - 1)
    const prevMarket = marketWithPrior[marketIndex + marketWithPrior.length - completed - 1]
    const prevAvg = avg5[i + previousVolume.length - 1]
    return {
      prev,
      forming: i === completed,
      limitUp: i < completed && estimatedLimitUp(tape, visible[i], i ? visible[i - 1][4] : tape.warmup.at(-1)!),
      fiveDay: deltaPct(bar[4], history[i + warmup.length - 5]),
      delta: bar[4] - prev,
      percent: deltaPct(bar[4], prev),
      amplitude: ((bar[2] - bar[3]) / prev) * 100,
      volumeRatio: prevAvg && volume[i] != null ? volume[i] / prevAvg : null,
      shChange: deltaPct(market[marketIndex].sh, prevMarket.sh),
      szChange: deltaPct(market[marketIndex].sz, prevMarket.sz),
    }
  })
  return { bars, prices, ma, dif, dea, macd, rsi, volume, vol5, market, marketAmount, market5, sessions }
}

export type Quotes = ReturnType<typeof quotes>

// Keep saved drawing coordinates, comparisons and simulator math on the
// anonymous scale. Only price-valued readings change units for the viewer.
export function priceReadout(data: Quotes, unit?: number): Quotes {
  if (unit === undefined) return data
  const convert = (price: number) => price * unit
  return {
    ...data,
    bars: data.bars.map(([date, o, h, l, c, v]) => [date, convert(o), convert(h), convert(l), convert(c), v]),
    prices: data.prices.map(convert),
    sessions: data.sessions.map(s => ({ ...s, prev: convert(s.prev), delta: convert(s.delta) })),
    ma: data.ma.map(({ n, values }) => ({ n, values: values.map(v => v === null ? null : convert(v)) })),
    dif: data.dif.map(convert), dea: data.dea.map(convert), macd: data.macd.map(convert),
  }
}
