import { liveQuote } from './liveQuote.ts'
import { lotSession, startingCash, money, rawPrice, type LotAccount } from './lots.ts'
import { closingTick, replayInterval, visibleMinutes, validateLegacyFills, minuteTime, type Fill, type Interval, type Playback } from './intraday.ts'
import { N, signed } from './engine.ts'
import type { Tape } from './types'
import type { Drawing } from './drawings'

export const walkLengths = [1, 5, 10] as const
export type WalkLength = typeof walkLengths[number]
export const actionText = {
  watch: '观望',
  buy: '买入',
  hold: '持有',
  sell: '主动卖出',
  stop: '止损',
  take: '止盈',
}
type Action = keyof typeof actionText
export const sizes = [25, 50, 75, 100] as const
type Size = typeof sizes[number]
type Order = {
  action: Action
  note: string
  // Fraction of free cash on a buy, or of held units on an exit. Legacy orders use 100%.
  size?: Size
  // Positive percentage distances from the simulated entry, checked at each close.
  stop?: number
  take?: number
}
export const responseText = { more: '准备买入', wait: '先观察', less: '回避风险' }
type Response = keyof typeof responseText
type Forecast = { expected: number; response: Response; reason?: string }
export const feedbackLabels = { join: '参与', wait: '等待', pass: '放弃' } as const
export const referenceLabels = { close: '昨收', high: '昨日高点', low: '昨日低点' } as const
export type Feedback = { choice: keyof typeof feedbackLabels; reference: keyof typeof referenceLabels; reason?: string }
export type Decision = Order & { fills?: Fill[]; interval?: Interval; forecast?: Forecast; feedback?: Feedback }
type Locked = { order: Order; expected: number }
export type WalkDraft = {
  decisions: Decision[]
  total: WalkLength
  action?: Action
  note: string
  stop: string
  take: string
  size?: Size
  expected?: string
  locked?: Locked
  response?: Response
  reason?: string
  live?: Playback
  observing?: boolean
  choice?: Feedback['choice']
  reference?: Feedback['reference']
}
export const startWalk = (total: WalkLength = 5): WalkDraft => ({
  decisions: [], total, note: '', stop: '', take: '',
  size: undefined, expected: undefined, locked: undefined, response: undefined, reason: undefined,
  live: undefined, observing: undefined, choice: undefined, reference: undefined,
})
export type WalkEntry = {
  drawings?: Drawing[]
  id: string
  caseId: string
  created: number
  day: string
  total: WalkLength
  decisions: Decision[]
  // Number of completed days at the close where the user chose to stay out until the end.
  bearishFrom?: number
  reflection?: string
}
type Trade = {
  lots?: number
  yuan?: number
  profit?: number
  tick?: number
  interval?: Interval
  action: Exclude<Action, 'watch' | 'hold'>
  day: number
  price: number
  change?: number
}
type Step = {
  profit?: number
  action: Action
  trade?: Trade
  blocked: boolean
  buyBlocked: boolean
  gap: number
  intraday: number
  exposure: number
  change: number
  floating?: number
  signal?: 'stop' | 'take'
  move: number
  volume: number | null
}
export type WalkSummary = {
  account?: LotAccount
  change: number
  market: number
  drawdown: number
  holding: boolean
  canAdd: boolean
  entry?: Trade
  trades: Trade[]
  steps: Step[]
}
export type WalkRow = WalkEntry & { tape: Tape; summary: WalkSummary }
export const isExpectation = (row: Pick<WalkEntry, 'decisions'>) => !!row.decisions[0]?.forecast
export const isFeedback = (row: Pick<WalkEntry, 'decisions'>) => row.decisions.some(d => !!d.feedback)

const pct = (v: number, base: number) => (v / base - 1) * 100
export const dayLabel = (n: number) => n ? 'T+' + n : 'T'

export function reading(tape: Tape, day: number) {
  const i = N - 1 + day
  const b = tape.bars[i]
  const avg = tape.bars.slice(i - 5, i).reduce((s, v) => s + v[5], 0) / 5
  return { move: pct(b[4], tape.bars[i - 1][4]), volume: avg ? b[5] / avg : null }
}

export function actions(floating?: number, canAdd = false): Action[] {
  if (floating === undefined) return ['watch', 'buy']
  const choices: Action[] = ['hold']
  if (canAdd) choices.push('buy')
  if (floating !== 0) choices.push(floating < 0 ? 'stop' : 'take')
  return [...choices, 'sell']
}

export function orderLabel(d: Order, holding: boolean) {
  if (d.action === 'hold' || d.action === 'watch') return actionText[d.action]
  const label = holding && d.action === 'buy' ? '加仓' : actionText[d.action]
  return d.size && d.size !== 100 ? label + ' ' + d.size + '%' : label
}

function validOrder(d: Order, floating?: number, canAdd = false) {
  return typeof d.note === 'string' && actions(floating, canAdd).includes(d.action) &&
    (d.size === undefined || (d.action !== 'watch' && d.action !== 'hold' && sizes.includes(d.size))) &&
    (d.stop === undefined && d.take === undefined || (
      d.action === 'buy' && floating === undefined &&
      (d.stop === undefined || (Number.isFinite(d.stop) && d.stop > 0 && d.stop < 100)) &&
      (d.take === undefined || (Number.isFinite(d.take) && d.take > 0))
    ))
}

export function orderFrom(draft: WalkDraft, summary: WalkSummary): Order | undefined {
  const { action, decisions, total, note, stop, take, size } = draft
  if (!action || draft.live || decisions.length >= total || draft.locked || draft.observing || draft.expected !== undefined || isExpectation(draft)) return
  const decision: Order = { action, note: note.trim() }
  if (size !== undefined && action !== 'watch' && action !== 'hold') decision.size = size
  if (action === 'buy' && !summary.holding) {
    const valid = (s: string) => !s || (/^\d{1,3}(\.\d{1,2})?$/.test(s) && +s > 0)
    if (!valid(stop) || +stop >= 100 || !valid(take)) return
    if (stop) decision.stop = Number(stop)
    if (take) decision.take = Number(take)
  }
  return validOrder(decision, summary.steps.at(-1)?.floating, summary.canAdd) ? decision : undefined
}

const validExpected = (n: number) => Number.isFinite(n) && Math.abs(n) <= 100
const validResponse = (s: Response) => typeof s === 'string' && Object.hasOwn(responseText, s)
const validForecast = (f: Forecast) => validExpected(f.expected) && validResponse(f.response) &&
  (f.reason === undefined || typeof f.reason === 'string')

function validFeedback(f: Feedback) {
  return !!f && Object.hasOwn(feedbackLabels, f.choice) && Object.hasOwn(referenceLabels, f.reference) &&
    (f.reason === undefined || typeof f.reason === 'string')
}

// A choice after the opening print is an observation, never a fill. Carry forward
// the existing position without placing another order.
export function feedbackDecision(draft: WalkDraft, summary: WalkSummary): Decision | undefined {
  if (!draft.observing || !draft.choice || draft.locked || draft.decisions.length >= draft.total ||
    draft.action || isExpectation(draft)) return
  const feedback: Feedback = { choice: draft.choice, reference: draft.reference ?? 'close' }
  if (draft.reason?.trim()) feedback.reason = draft.reason.trim()
  if (validFeedback(feedback)) return { action: summary.holding ? 'hold' : 'watch', note: draft.note.trim(), feedback }
}

// Only unfinished rounds need migration. Preserve past executions and notes.
// Once the opening price was seen, the pending order cannot be edited or filled.
export function restoreFeedbackDraft(draft: WalkDraft): WalkDraft {
  if (draft.observing) return draft
  const decisions = draft.decisions.map(({ forecast, ...order }) => {
    if (forecast?.reason) order.note = [order.note, forecast.reason].filter(Boolean).join(' · ')
    return order
  })
  return {
    ...startWalk(draft.total), decisions, note: draft.note,
    ...(draft.locked && { observing: true, reference: 'close', reason: draft.reason }),
  }
}

// The tick index belongs to that day's recording. Never reinterpret a saved
// five-minute trade just because finer data is now available for the same day.
const validInterval = (v: unknown) => v === undefined || v === 1 || v === 5
function recordedInterval(interval?: Interval) {
  if (!validInterval(interval)) throw Error('分时周期无效')
  return interval === undefined ? {} : { interval }
}

export function skipDay(draft: WalkDraft, summary: WalkSummary, interval?: Interval): Decision {
  return { action: summary.holding ? 'hold' : 'watch', fills: [], ...recordedInterval(interval), note: draft.note.trim() }
}

export function bearishWalk(tape: Tape, draft: WalkDraft, summary: WalkSummary, replay: boolean) {
  const bearishFrom = draft.decisions.length
  if (summary.holding || draft.live || draft.observing || draft.action || draft.locked ||
      draft.expected !== undefined || isExpectation(draft) || bearishFrom >= draft.total) return
  const decisions = draft.decisions.slice()
  for (let i = bearishFrom; i < draft.total; i++) {
    const note = i === bearishFrom ? draft.note.trim() : ''
    decisions.push(replay
      ? skipDay({ ...draft, note }, summary, replayInterval(tape.symbol, tape.bars[N + i][0]))
      : { action: 'watch', note })
  }
  return { decisions, bearishFrom }
}

// A bearish call compares closes. The buy-and-hold benchmark starts at the next open.
export function bearishResult({ tape, total, bearishFrom: from }: WalkRow) {
  if (from === undefined) return
  const start = tape.bars[N - 1 + from][4]
  const end = tape.bars[N - 1 + total][4]
  const verdict = end < start ? '看空命中' : end > start ? '看空未命中' : '看空 · 平盘'
  return { from, start, end, change: pct(end, start), verdict }
}

export function decisionFrom(draft: WalkDraft, summary: WalkSummary): Decision | undefined {
  if (draft.live) {
    const { interval, tick, fills } = draft.live
    if (!validInterval(interval) || tick !== closingTick(interval) || draft.decisions.length >= draft.total) return
    return { action: fills[0]?.action ?? (summary.holding ? 'hold' : 'watch'), fills, ...recordedInterval(interval), note: draft.note.trim() }
  }
  return draft.observing ? feedbackDecision(draft, summary) : orderFrom(draft, summary)
}

// Only the opening print is available here. Even fillability depends on the full
// bar and must wait for the next close.
export function openingReading(tape: Tape, day: number) {
  const open = tape.bars[N + day][1]
  return { price: open / tape.bars[0][4] * 100, gap: pct(open, tape.bars[N + day - 1][4]) }
}

export function openingReference(tape: Tape, day: number, ref: Feedback['reference']) {
  const prior = tape.bars[N + day - 1]
  const level = prior[ref === 'close' ? 4 : ref === 'high' ? 2 : 3]
  const open = tape.bars[N + day][1]
  return { level, price: level / tape.bars[0][4] * 100, distance: pct(open, level) }
}

export function surprise(gap: number, expected: number) {
  const error = Math.round((gap - expected) * 100) / 100
  return { error, label: error > 0.5 ? '强于预期' : error < -0.5 ? '弱于预期' : '符合预期' }
}

export function responseLabel(response: Response, held: boolean) {
  if (held && response !== 'wait') return response === 'more' ? '准备加仓' : '准备减仓'
  return responseText[response]
}

export function openingFeedback(d: Decision, step: Step) {
  if (!d.forecast) return
  const { expected, response } = d.forecast
  const plan = d.action === 'buy' ? 'more' : d.action === 'watch' || d.action === 'hold' ? 'wait' : 'less'
  const matched = response === 'wait' || !step.intraday ? null :
    response === 'more' ? step.intraday > 0 : step.intraday < 0
  return { ...surprise(step.gap, expected), changed: plan !== response, matched }
}

export function expectationStats(rows: Pick<WalkRow, 'decisions' | 'summary'>[]) {
  const readings = rows.flatMap(({ decisions, summary }) => decisions.flatMap((d, i) => {
    const feedback = openingFeedback(d, summary.steps[i])
    return feedback ? [feedback] : []
  }))
  if (!readings.length) return
  const tally = (changed: boolean) => {
    const group = readings.filter((r) => r.changed === changed && r.matched !== null)
    return { count: group.length, matches: group.filter((r) => r.matched).length }
  }
  return {
    count: readings.length,
    changed: readings.filter((r) => r.changed).length,
    within: readings.filter((r) => Math.abs(r.error) <= 0.5).length,
    absoluteError: readings.reduce((s, r) => s + Math.abs(r.error), 0) / readings.length,
    kept: tally(false), revised: tally(true),
  }
}

// Before settlement, use only opening data, completed intervals and clicks.
export function liveReading(tape: Tape, i: number, live: Playback, summary: WalkSummary) {
  const bar = tape.bars[N + i]
  const previous = tape.bars[N + i - 1][4]
  const clock = recordedInterval(live.interval)
  const path = visibleMinutes(tape.symbol, bar[0], bar[1], live.tick, live.interval)
  const quote = liveQuote(tape, i + 1, path.prices, path.volumes,
    live.tick === closingTick(live.interval) ? bar[5] : undefined, live.interval)
  const first = live.fills?.[0]
  if (summary.account || (!summary.trades.length && (!first || first.lots !== undefined))) {
    const { account, receipts, change, floating } = lotSession(tape.symbol, bar[0], i + 1, previous, path, live, summary.account)
    return {
      ...path, quote, receipts: receipts.map(receipt => ({ ...receipt, ...clock })), previous,
      move: pct(path.prices[live.tick], previous), account, change, floating,
      realized: receipts.at(-1)?.change, lastProfit: receipts.at(-1)?.profit, holding: account.lots > 0,
    }
  }
  validateLegacyFills(live, summary.holding, path.volumes)
  if (summary.canAdd) throw Error('分时回放不支持部分仓位')
  const current = path.prices[live.tick]
  const scale = tape.bars[0][4] / 100
  let basis = summary.entry && summary.entry.price * scale
  let mark = previous
  let value = 1 + summary.change / 100
  let realized: number | undefined
  for (const fill of live.fills) {
    const price = path.prices[fill.tick]
    if (basis !== undefined) {
      value *= price / mark
      realized = pct(price, basis)
      basis = undefined
    } else {
      mark = basis = price
    }
  }
  if (basis !== undefined) value *= current / mark
  const receipts = live.fills.map(fill => ({
    ...fill, ...clock, yuan: rawPrice(tape.symbol, bar[0], bar[1], path.prices[fill.tick]),
  }))
  return { ...path, quote, receipts, previous, account: undefined, lastProfit: undefined, move: pct(current, previous), realized, holding: basis !== undefined,
    floating: basis === undefined ? undefined : pct(current, basis), change: Math.abs(value - 1) < 1e-12 ? 0 : (value - 1) * 100 }
}

// One decision consumes exactly one previously unseen bar. No price from a later day
// participates in the open, mark-to-market, volume ratio or threshold check.
export function simulate(tape: Tape, decisions: Decision[]): WalkSummary {
  const { bars } = tape
  const trades: Trade[] = []
  const steps: Step[] = []
  let entry: Trade | undefined
  let account: LotAccount | undefined
  let cost = 0, units = 0, cash = 1, peak = 1, drawdown = 0
  for (const [i, d] of decisions.entries()) {
    if (d.interval !== undefined && d.fills === undefined) throw Error('日线订单不能指定分时周期')
    if (account && !d.fills) throw Error('手数交易不能混用旧版订单')
    // The lot ledger checks affordability after crediting any overnight adjustment.
    if (!validOrder(d, steps.at(-1)?.floating, !!entry && (!!account || cash > 0))) throw Error('持仓状态与操作不符')
    if (!!d.forecast !== !!decisions[0].forecast ||
        (d.forecast !== undefined && !validForecast(d.forecast)) ||
        (d.feedback !== undefined && (d.forecast !== undefined || !validFeedback(d.feedback) ||
          (d.action !== 'watch' && d.action !== 'hold')))) {
      throw Error('开盘预案不完整')
    }
    const day = i + 1
    const [, open, high, low, close, volume] = bars[N + i]
    const prev = bars[N + i - 1][4]
    const action = d.action
    const fraction = (d.size ?? 100) / 100
    const buyBlocked = volume <= 0 || (high === low && open > prev)
    let trade: Trade | undefined
    let blocked = false
    if (d.fills !== undefined) {
      const clock = recordedInterval(d.interval)
      const live = { tick: closingTick(d.interval), fills: d.fills, ...clock }
      const path = visibleMinutes(tape.symbol, bars[N + i][0], open, live.tick, d.interval)
      if (d.feedback || d.forecast || d.size || d.stop || d.take ||
        action !== (d.fills[0]?.action ?? (entry ? 'hold' : 'watch'))) throw Error('分时操作与持仓不符')
      if (account || (!trades.length && d.fills[0]?.lots !== undefined)) {
        const session = lotSession(tape.symbol, bars[N + i][0], day, prev, path, live, account)
        account = session.account
        for (const receipt of session.receipts) {
          const executed = { ...receipt, ...clock, day, price: path.prices[receipt.tick] / bars[0][4] * 100 }
          trade ??= executed
          trades.push(executed)
        }
        cost = account.average * close / account.price
        entry = account.lots ? { action: 'buy', day: account.entryDay, price: cost / bars[0][4] * 100 } : undefined
      } else {
        if (entry && cash > 0) throw Error('旧版分时操作与持仓不符')
        validateLegacyFills(live, !!entry, path.volumes)
        for (const fill of d.fills) {
          const price = path.prices[fill.tick]
          const executed: Trade = {
            ...fill, ...clock, day, price: price / bars[0][4] * 100, yuan: rawPrice(tape.symbol, bars[N + i][0], open, price),
          }
          if (fill.action === 'buy') {
            cost = price
            units = cash / price
            cash = 0
            entry = executed
          } else {
            executed.change = pct(price, cost)
            cash = units * price
            units = 0
            entry = undefined
          }
          trade ??= executed
          trades.push(executed)
        }
      }
    } else if (action !== 'watch' && action !== 'hold') {
      // Conservative simulation for one-price days, without inferring a limit from the board.
      blocked = action === 'buy' ? buyBlocked : volume <= 0 || (high === low && open < prev)
      if (!blocked) {
        trade = { action, day, price: open / bars[0][4] * 100 }
        if (action === 'buy') {
          const spent = cash * fraction
          const bought = spent / open
          cost = entry ? (units * cost + spent) / (units + bought) : open
          units += bought
          cash -= spent
          // Preserve the original entry date and its percentage plan on adds.
          // Trades retain their actual opening prices in the journal.
          entry = entry ? { ...entry, price: cost / bars[0][4] * 100 } : trade
        } else {
          trade.change = pct(open, cost)
          const sold = units * fraction
          cash += sold * open
          units -= sold
          if (!units) entry = undefined
        }
        trades.push(trade)
      }
    }
    const value = account ? 1 + account.profit / startingCash : cash + units * close
    peak = Math.max(peak, value)
    drawdown = Math.min(drawdown, pct(value, peak))
    const step: Step = {
      ...reading(tape, day), action, trade, blocked, buyBlocked,
      ...(account && { profit: account.profit }),
      change: Math.abs(value - 1) < 1e-12 ? 0 : pct(value, 1),
      gap: pct(open, prev), intraday: pct(close, open), exposure: account?.exposure ?? units * close / value * 100,
    }
    if (entry) {
      const { stop, take } = decisions[entry.day - 1]
      step.floating = Math.abs(pct(close, cost)) < 1e-9 ? 0 : pct(close, cost)
      // Only closes count. Tolerate binary floating-point error exactly on a threshold.
      if (stop && step.floating <= -stop + 1e-9) step.signal = 'stop'
      if (take && step.floating >= take - 1e-9) step.signal = 'take'
    }
    steps.push(step)
  }
  return {
    change: steps.at(-1)?.change ?? 0,
    market: steps.length ? pct(bars[N - 1 + steps.length][4], bars[N][1]) : 0,
    drawdown, holding: !!entry, canAdd: !!entry && (account ? account.maxBuy > 0 : cash > 0), entry, trades, steps,
    ...(account && { account }),
  }
}

export function walkRows(entries: WalkEntry[], bank: Map<string, Tape>): WalkRow[] {
  return entries.flatMap((e) => {
    const tape = bank.get(e?.caseId)
    if (!tape || !walkLengths.includes(e.total) || !Array.isArray(e.decisions) || e.decisions.length !== e.total) return []
    try {
      const from = e.bearishFrom
      if (from !== undefined && (!Number.isInteger(from) || from < 0 || from >= e.total ||
        e.decisions.slice(from).some(d => d.action !== 'watch' || d.fills?.length || d.feedback || d.forecast))) return []
      return [{ ...e, tape, summary: simulate(tape, e.decisions) }]
    } catch {
      return []
    }
  })
}

export function validWalkDraft(tape: Tape, draft: WalkDraft) {
  if (!walkLengths.includes(draft.total) || !Array.isArray(draft.decisions) || draft.decisions.length >= draft.total ||
    [draft.note, draft.stop, draft.take].some((s) => typeof s !== 'string')) return false
  try {
    const summary = simulate(tape, draft.decisions)
    const floating = summary.steps.at(-1)?.floating
    if (draft.live !== undefined) {
      if (draft.observing || draft.action || draft.locked || draft.expected !== undefined || isExpectation(draft)) return false
      liveReading(tape, draft.decisions.length, draft.live, summary)
      return true
    }
    if (draft.observing || draft.choice !== undefined || draft.reference !== undefined) {
      return draft.observing === true && !draft.locked && !draft.action && !draft.response &&
        !isExpectation(draft) && draft.expected === undefined &&
        (draft.reason === undefined || typeof draft.reason === 'string') &&
        (draft.choice === undefined || Object.hasOwn(feedbackLabels, draft.choice)) &&
        (draft.reference === undefined || Object.hasOwn(referenceLabels, draft.reference))
    }
    if (draft.decisions.length && !isExpectation(draft) && (draft.locked || draft.expected !== undefined)) return false
    if (draft.expected !== undefined && typeof draft.expected !== 'string' ||
        draft.reason !== undefined && (!draft.locked || typeof draft.reason !== 'string') ||
        draft.size !== undefined && !sizes.includes(draft.size) ||
        draft.response !== undefined && (!draft.locked || !validResponse(draft.response))) return false
    if (draft.locked !== undefined) {
      return validExpected(draft.locked.expected) && validOrder(draft.locked.order, floating, summary.canAdd)
    }
    return !draft.action || actions(floating, summary.canAdd).includes(draft.action)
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
export function planResponses(rows: (Pick<WalkRow, 'summary'> & Partial<Pick<WalkRow, 'decisions'>>)[]) {
  const totals = { stop: { held: 0, filled: 0, blocked: 0 }, take: { held: 0, filled: 0, blocked: 0 } }
  for (const { summary: { steps }, decisions } of rows) {
    const seen = new Set<Step['signal']>()
    for (let i = 0; i < steps.length - 1; i++) {
      const { signal, trade } = steps[i]
      if (trade?.action === 'buy' && steps[i - 1]?.floating === undefined) seen.clear()
      if (!signal || seen.has(signal)) continue
      seen.add(signal)
      if (decisions?.[i + 1]?.feedback || decisions?.[i + 1]?.fills) continue
      const next = steps[i + 1]
      totals[signal][next.action === 'buy' || next.action === 'hold' ? 'held' : next.blocked ? 'blocked' : 'filled']++
    }
  }
  return totals
}

export function walkReview({ summary: s, decisions }: WalkRow) {
  if (decisions.some(d => d.fills)) {
    const last = s.trades.at(-1)
    if (!last) return '本轮全程观望。回看日 K 和分时，哪一次量价变化最值得留意？'
    const when = '第 ' + last.day + ' 天 ' + (last.tick === undefined ? '开盘' : minuteTime(last.tick, last.interval))
    if (last.lots && s.account) {
      const side = last.action === 'buy' ? '买入' : '卖出'
      const balance = s.holding ? '期末持有 ' + s.account.lots + ' 手，按收盘价估值。' : '期末已空仓。'
      return when + ' ' + side + ' ' + last.lots + ' 手' +
        (last.profit == null ? '。' : '，本笔盈亏 ' + money(last.profit) + '。') + balance
    }
    return last.change !== undefined ? when + ' 卖出，这笔交易 ' + signed(last.change) + '。' :
      when + ' 买入，期末仍持有，按最后一天收盘价估值。'
  }
  const triggered = s.steps.findIndex((step) => step.signal)
  if (triggered !== -1) {
    const step = s.steps[triggered]
    const when = dayLabel(triggered + 1) + ' 收盘达到' + actionText[step.signal!] + '线。'
    const next = s.steps[triggered + 1]
    if (!next) return when + '这已是最后一天，未模拟次日卖出。'
    if (next.action === 'buy') return when + '你选择了加仓' + (next.blocked ? '，次日未模拟成交。' : '。加仓后按新均价重算退出线。')
    if (next.blocked) return when + '你选择了离场，但下一日未模拟成交。'
    if (decisions[triggered + 1]?.feedback) return when + '你查看了次日开盘，原仓位保持不变。'
    if (!next.trade) return when + '你选择继续持有。回看当天的量价，是什么让你改变了原计划？'
    const exit = next.floating === undefined ? '退出' : '减仓'
    return when + '当时浮动 ' + signed(step.floating!) + '，次日开盘' + exit + '，这一笔为 ' + signed(next.trade.change!) + '。'
  }
  const exit = s.steps.findIndex((step) => step.trade?.change !== undefined)
  if (exit !== -1) {
    const t = s.steps[exit].trade!
    return dayLabel(exit) + ' 收盘选择' + orderLabel(decisions[exit], true) + '，当时浮动 ' + signed(s.steps[exit - 1].floating!) +
      '。次日开盘' + (s.steps[exit].floating === undefined ? '退出' : '减仓') + '，这一笔为 ' + signed(t.change!) + '。'
  }
  if (s.steps.some((step) => step.blocked)) return '有操作未能模拟成交。回看当天的开盘和成交量，原计划还适用吗？'
  if (!s.entry && decisions.some(d => d.feedback)) return '本轮没有模拟成交。回看开盘时的选择和随后的日内走势。'
  if (!s.entry) return '全程观望。回看这 ' + decisions.length + ' 天，哪一天最接近你的买入条件？'
  return dayLabel(s.entry.day) + ' 开盘买入，期末仍持有。若明天走势转弱，什么信号会让你离场？'
}
