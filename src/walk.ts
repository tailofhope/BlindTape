import { N, signed } from './engine.ts'
import type { Tape } from './types'
import type { Drawing } from './drawings'

export type WalkLength = 5 | 10
export const actionText = {
  watch: '观望',
  buy: '买入',
  hold: '持有',
  sell: '主动卖出',
  stop: '止损',
  take: '止盈',
}
type Action = keyof typeof actionText
export type Decision = {
  action: Action
  note: string
  // Positive percentage distances from the simulated entry, checked at each close.
  stop?: number
  take?: number
}
export type WalkDraft = {
  decisions: Decision[]
  total: WalkLength
  action?: Action
  note: string
  stop: string
  take: string
}
export const startWalk = (total: WalkLength = 5): WalkDraft => ({
  decisions: [], total, note: '', stop: '', take: '',
})
export type WalkEntry = {
  drawings?: Drawing[]
  id: string
  caseId: string
  created: number
  day: string
  total: WalkLength
  decisions: Decision[]
  reflection?: string
}
type Trade = {
  action: Exclude<Action, 'watch' | 'hold'>
  day: number
  price: number
  change?: number
}
type Step = {
  trade?: Trade
  blocked: boolean
  change: number
  floating?: number
  signal?: 'stop' | 'take'
  move: number
  volume: number | null
}
export type WalkSummary = {
  change: number
  market: number
  drawdown: number
  holding: boolean
  entry?: Trade
  trades: Trade[]
  steps: Step[]
}
export type WalkRow = WalkEntry & { tape: Tape; summary: WalkSummary }

const pct = (v: number, base: number) => (v / base - 1) * 100
export const dayLabel = (n: number) => n ? 'T+' + n : 'T'

export function reading(tape: Tape, day: number) {
  const i = N - 1 + day
  const b = tape.bars[i]
  const avg = tape.bars.slice(i - 5, i).reduce((s, v) => s + v[5], 0) / 5
  return { move: pct(b[4], tape.bars[i - 1][4]), volume: avg ? b[5] / avg : null }
}

export function actions(floating?: number): Action[] {
  if (floating === undefined) return ['watch', 'buy']
  if (floating === 0) return ['hold', 'sell']
  return ['hold', floating < 0 ? 'stop' : 'take', 'sell']
}

export function decisionFrom(draft: WalkDraft, summary: WalkSummary): Decision | undefined {
  const { action, decisions, total, note, stop, take } = draft
  if (!action || decisions.length >= total || !actions(summary.steps.at(-1)?.floating).includes(action)) return
  const decision: Decision = { action, note: note.trim() }
  if (action === 'buy') {
    const valid = (s: string) => !s || (/^\d{1,3}(\.\d{1,2})?$/.test(s) && +s > 0)
    if (!valid(stop) || +stop >= 100 || !valid(take)) return
    if (stop) decision.stop = Number(stop)
    if (take) decision.take = Number(take)
  }
  return decision
}

// One decision consumes exactly one previously unseen bar. No price from a later day
// participates in the open, mark-to-market, volume ratio or threshold check.
export function simulate(tape: Tape, decisions: Decision[]): WalkSummary {
  const { bars } = tape
  const trades: Trade[] = []
  const steps: Step[] = []
  let entry: Trade | undefined
  let cost = 0, cash = 1, peak = 1, drawdown = 0
  for (const [i, d] of decisions.entries()) {
    const day = i + 1
    const [, open, high, low, close, volume] = bars[N + i]
    const prev = bars[N + i - 1][4]
    const action = d.action
    if (typeof d.note !== 'string' || !actions(steps.at(-1)?.floating).includes(action)) throw Error('持仓状态与操作不符')
    if ([d.stop, d.take].some((v) => v !== undefined && (!Number.isFinite(v) || v <= 0))) throw Error('无效的退出计划')
    let trade: Trade | undefined
    let blocked = false
    if (action !== 'watch' && action !== 'hold') {
      // Conservative simulation for one-price days, without inferring a limit from the board.
      blocked = volume <= 0 || (high === low && (action === 'buy' ? open > prev : open < prev))
      if (!blocked) {
        trade = { action, day, price: open / bars[0][4] * 100 }
        if (action === 'buy') {
          entry = trade
          cost = open
        } else {
          trade.change = pct(open, cost)
          cash *= open / cost
          entry = undefined
        }
        trades.push(trade)
      }
    }
    const value = entry ? cash * (close / cost) : cash
    peak = Math.max(peak, value)
    drawdown = Math.min(drawdown, pct(value, peak))
    const step: Step = { ...reading(tape, day), trade, blocked, change: pct(value, 1) }
    if (entry) {
      const { stop, take } = decisions[entry.day - 1]
      step.floating = pct(close, cost)
      // Only closes count. Tolerate binary floating-point error exactly on a threshold.
      if (stop && step.floating <= -stop + 1e-9) step.signal = 'stop'
      if (take && step.floating >= take - 1e-9) step.signal = 'take'
    }
    steps.push(step)
  }
  return {
    change: steps.at(-1)?.change ?? 0,
    market: steps.length ? pct(bars[N - 1 + steps.length][4], bars[N][1]) : 0,
    drawdown, holding: !!entry, entry, trades, steps,
  }
}

export function walkRows(entries: WalkEntry[], bank: Map<string, Tape>): WalkRow[] {
  return entries.flatMap((e) => {
    const tape = bank.get(e?.caseId)
    if (!tape || ![5, 10].includes(e.total) || !Array.isArray(e.decisions) || e.decisions.length !== e.total) return []
    try {
      return [{ ...e, tape, summary: simulate(tape, e.decisions) }]
    } catch {
      return []
    }
  })
}

export function validWalkDraft(tape: Tape, draft: WalkDraft) {
  if (![5, 10].includes(draft.total) || !Array.isArray(draft.decisions) || draft.decisions.length >= draft.total ||
    [draft.note, draft.stop, draft.take].some((s) => typeof s !== 'string')) return false
  try {
    const summary = simulate(tape, draft.decisions)
    return !draft.action || actions(summary.steps.at(-1)?.floating).includes(draft.action)
  } catch {
    return false
  }
}

export function planLevels(s: WalkSummary, decisions: Decision[]) {
  if (!s.entry) return
  const { stop, take } = decisions[s.entry.day - 1]
  return {
    stop: stop && s.entry.price * (1 - stop / 100),
    take: take && s.entry.price * (1 + take / 100),
  }
}

// Count the first closing trigger for each line in a position. A blocked exit is
// an attempt to leave, and a terminal signal gives no opportunity to respond.
export function planResponses(rows: Pick<WalkRow, 'summary'>[]) {
  const totals = { stop: { held: 0, filled: 0, blocked: 0 }, take: { held: 0, filled: 0, blocked: 0 } }
  for (const { summary: { steps } } of rows) {
    const seen = new Set<Step['signal']>()
    for (let i = 0; i < steps.length - 1; i++) {
      const { signal, trade } = steps[i]
      if (trade?.action === 'buy') seen.clear()
      if (!signal || seen.has(signal)) continue
      seen.add(signal)
      const next = steps[i + 1]
      totals[signal][next.blocked ? 'blocked' : next.trade ? 'filled' : 'held']++
    }
  }
  return totals
}

export function walkReview({ summary: s, decisions }: WalkRow) {
  const triggered = s.steps.findIndex((step) => step.signal)
  if (triggered !== -1) {
    const step = s.steps[triggered]
    const when = dayLabel(triggered + 1) + ' 收盘达到' + actionText[step.signal!] + '线。'
    const next = s.steps[triggered + 1]
    if (!next) return when + '这已是最后一天，未模拟次日卖出。'
    if (next.blocked) return when + '你选择了离场，但下一日未模拟成交。'
    if (!next.trade) return when + '你选择继续持有。回看当天的量价，是什么让你改变了原计划？'
    return when + '当时浮动 ' + signed(step.floating!) + '，次日开盘退出，这一笔为 ' + signed(next.trade.change!) + '。'
  }
  const exit = s.steps.findIndex((step) => step.trade?.change !== undefined)
  if (exit !== -1) {
    const t = s.steps[exit].trade!
    return dayLabel(exit) + ' 收盘选择' + actionText[t.action] + '，当时浮动 ' + signed(s.steps[exit - 1].floating!) +
      '。次日开盘退出，这一笔为 ' + signed(t.change!) + '。'
  }
  if (s.steps.some((step) => step.blocked)) return '有操作未能模拟成交。回看当天的开盘和成交量，原计划还适用吗？'
  if (!s.entry) return '全程观望。回看这 ' + decisions.length + ' 天，哪一天最接近你的买入条件？'
  return dayLabel(s.entry.day) + ' 开盘买入，期末仍持有。若明天走势转弱，什么信号会让你离场？'
}
