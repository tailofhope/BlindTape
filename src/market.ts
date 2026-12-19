import market from './data/market.json' with { type: 'json' }
import { N, signed } from './engine.ts'
import type { Tape } from './types'

type Day = [number, number, number, number]
const byDate = market as unknown as Record<string, Day>

const sessions = Object.keys(byDate).sort()
const dayIndex = new Map(sessions.map((day, i) => [day, i]))

export function marketRows(tape: Tape, length: number, prelude = 0) {
  const start = dayIndex.get(tape.bars[0][0])!
  const earlier = sessions.slice(Math.max(0, start - prelude), start)
  return [...earlier, ...tape.bars.slice(0, length).map((b) => b[0])].map((date) => {
    const [shVol, sh, sz, szVol] = byDate[date]
    return { volume: shVol + szVol, shVol, szVol, sh, sz }
  })
}
export function contextMetrics(tape: Tape) {
  const daily = marketRows(tape, N)
  const last = daily[N - 1],
    prev = daily[N - 6]
  const avg = daily.slice(-6, -1).reduce((v, b) => v + b.volume, 0) / 5
  const ratio = (last.volume / avg).toFixed(2) + ' 倍'
  const sh = signed((last.sh / prev.sh - 1) * 100)
  const sz = signed((last.sz / prev.sz - 1) * 100)
  return {
    metrics: { 大盘量相对此前5日均量: ratio, 上证近5日涨跌幅: sh, 深成近5日涨跌幅: sz },
    text:
      '近 5 日上证综指 ' + sh + '，深成指 ' + sz + '。判断日两指数量合计为此前 5 日均量的 ' + ratio + '。',
  }
}
