import market from './data/market.json' with { type: 'json' }
import amounts from './data/marketAmount.json' with { type: 'json' }
import { N, signed } from './engine.ts'
import type { Tape } from './types'

type Day = [number, number, number, number]
const byDate = market as unknown as Record<string, Day>
const yuan = amounts as Record<string, number[]>

const sessions = Object.keys(byDate).sort()
const dayIndex = new Map(sessions.map((day, i) => [day, i]))

export function formatAmount(amount: number | null) {
  if (amount == null || !Number.isFinite(amount)) return '—'
  return amount >= 1e12 ? (amount / 1e12).toFixed(2) + ' 万亿元' : Math.round(amount / 1e8) + ' 亿元'
}

// Only combine a complete pair of exchange amounts. The two volume fields
// in market.json are in lots and cannot fill a missing yuan observation.
function amountsAt(date: string) {
  const pair = yuan[date]
  if (!pair || pair.length !== 2 || !pair.every(n => Number.isFinite(n) && n > 0)) {
    return { shAmount: null, szAmount: null, amount: null }
  }
  const [shAmount, szAmount] = pair
  return { shAmount, szAmount, amount: shAmount + szAmount }
}

// The line includes its selected day. The relative reading uses yesterday's line.
export function amountMA5(date: string) {
  const end = dayIndex.get(date)
  if (end === undefined || end < 4) return null
  let sum = 0
  for (let i = end - 4; i <= end; i++) {
    const { amount } = amountsAt(sessions[i])
    if (amount === null) return null
    sum += amount
  }
  return sum / 5
}

export function amountSummary(date: string) {
  const current = amountsAt(date)
  const prev = sessions[(dayIndex.get(date) ?? 0) - 1]
  const previousAmount = prev ? amountsAt(prev).amount : null
  const priorMean = prev ? amountMA5(prev) : null
  const ratio = current.amount !== null && priorMean ? current.amount / priorMean : null
  return { ...current, previousAmount, ratio }
}

export function marketRows(tape: Tape, length: number, prelude = 0) {
  const start = dayIndex.get(tape.bars[0][0])!
  const earlier = sessions.slice(Math.max(0, start - prelude), start)
  return [...earlier, ...tape.bars.slice(0, length).map((b) => b[0])].map((date) => {
    const [, sh, sz] = byDate[date]
    return { ...amountsAt(date), sh, sz }
  })
}
export function contextMetrics(tape: Tape) {
  const date = tape.bars[N - 1][0]
  const { amount, ratio } = amountSummary(date)
  const current = byDate[date]
  const prev = byDate[tape.bars[N - 6][0]]
  const sh = signed((current[1] / prev[1] - 1) * 100)
  const sz = signed((current[2] / prev[2] - 1) * 100)
  const relative = ratio === null ? '—' : ratio.toFixed(2) + ' 倍'
  return {
    metrics: { 沪深成交额: formatAmount(amount), 大盘成交额相对此前5日均值: relative, 上证近5日涨跌幅: sh, 深成近5日涨跌幅: sz },
    text: '近 5 日上证综指 ' + sh + '，深成指 ' + sz + '。判断日沪深成交额' +
      (amount === null ? '暂无数据' : ' ' + formatAmount(amount)) +
      (ratio === null ? '' : '，为前 5 日均值的 ' + relative) + '。',
  }
}
