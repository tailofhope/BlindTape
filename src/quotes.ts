import { N, anonymize, indicators, movingAverage } from './engine.ts'
import { estimatedLimitUp } from './limitUp.ts'
import { marketRows } from './market.ts'
import type { Tape } from './types'

export const deltaPct = (value: number, prior: number) => (value / prior - 1) * 100

// Derive the whole chart from the visible prefix. Its geometry, overlays and
// cursor readouts must never depend on the answer while training.
export function quotes(tape: Tape, reveal: number) {
  const visible = tape.bars.slice(0, N + reveal)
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
  const volume = visible.map((b) => b[5])
  const previousVolume = tape.warmupVolume ?? []
  const volumeWithPrior = [...previousVolume, ...volume]
  const avg5 = movingAverage(volumeWithPrior, 5)
  const vol5 = avg5.slice(previousVolume.length)
  const marketWithPrior = marketRows(tape, visible.length, 5)
  const market = marketWithPrior.slice(-visible.length)
  const marketVolume = market.map((b) => b.volume)
  const market5 = movingAverage(
    marketWithPrior.map((b) => b.volume),
    5,
  ).slice(-visible.length)
  const sessions = bars.map((bar, i) => {
    const prev = history[i + warmup.length - 1]
    const prevMarket = marketWithPrior[i + marketWithPrior.length - visible.length - 1]
    const prevAvg = avg5[i + previousVolume.length - 1]
    return {
      prev,
      limitUp: estimatedLimitUp(tape, visible[i], i ? visible[i - 1][4] : tape.warmup.at(-1)!),
      fiveDay: deltaPct(bar[4], history[i + warmup.length - 5]),
      delta: bar[4] - prev,
      percent: deltaPct(bar[4], prev),
      amplitude: ((bar[2] - bar[3]) / prev) * 100,
      volumeRatio: prevAvg ? volume[i] / prevAvg : null,
      shChange: deltaPct(market[i].sh, prevMarket.sh),
      szChange: deltaPct(market[i].sz, prevMarket.sz),
    }
  })
  return { bars, prices, ma, dif, dea, macd, rsi, volume, vol5, market, marketVolume, market5, sessions }
}

export type Quotes = ReturnType<typeof quotes>
