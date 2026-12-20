import { boardNames, dirText, horizons, stats, tags, validRange, type Scored } from './engine.ts'
import { actionText, planResponses, type WalkRow } from './walk.ts'

export type GrowthInput = { mode: 'predict'; rows: Scored[] } | { mode: 'walk'; rows: WalkRow[] }
export type GrowthScope = { kind: 'week' } | { kind: 'last'; count: number }
export type Metrics = Record<string, number>
export type GrowthSummary = {
  task: 'growth'
  mode: GrowthInput['mode']
  period: GrowthScope['kind']
  firstOnly: boolean
  current: Metrics
  previous?: Metrics
}

const themes = ['缩量回踩', '放量突破', '冲高回落', '放量下破', '超跌反弹', '箱体震荡']
export const predictGroups = [
  dirText('up'), dirText('down'), ...horizons.map((n) => n + '日'), ...themes, ...tags, ...Object.values(boardNames),
]
const groupKeys = new Set(predictGroups.flatMap((label) => [label + '有效', label + '答对']))
const empty = {
  predict: { 题数: 0, 答对: 0, 平盘: 0, 平均信心: 0, 高信心有效: 0, 高信心答对: 0 },
  walk: {
    题数: 0, 有买入: 0, 期末持仓: 0, 盈利轮次: 0, 亏损轮次: 0, 买入未成交: 0,
    止损触线持有: 0, 止损触线离场: 0, 止损触线未成交: 0,
    止盈触线持有: 0, 止盈触线离场: 0, 止盈触线未成交: 0,
    主动卖出: 0, 止损: 0, 止盈: 0, 离场未成交: 0,
  },
}

export function validGrowthMetrics(mode: GrowthInput['mode'], value: unknown): value is Metrics {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(empty, mode)) return false
  const required = empty[mode]
  const m = value as Metrics
  return Object.keys(required).every((k) => Object.hasOwn(m, k)) &&
    Object.entries(m).every(([k, n]) => Number.isInteger(n) && n >= 0 && n <= 1_000_000 &&
      (Object.hasOwn(required, k) || (mode === 'predict' && groupKeys.has(k)))) && m.题数 > 0
}

function predictMetrics(rows: Scored[]): Metrics {
  const { wins, count } = stats(rows)
  const m: Metrics = { ...empty.predict, 题数: rows.length, 答对: wins, 平盘: rows.length - count }
  for (const e of rows) {
    if (e.outcome === 'flat') continue
    const won = Number(e.outcome === 'win')
    m.平均信心 += e.confidence
    if (e.confidence >= 85) {
      m.高信心有效++
      m.高信心答对 += won
    }
    // Deck themes and saved tags may contain arbitrary text. Only count built-in labels.
    const groups = [dirText(e.direction), e.horizon + '日', boardNames[e.tape.board]]
    if (themes.includes(e.tape.theme)) groups.push(e.tape.theme)
    for (const tag of tags) if (e.tags.includes(tag)) groups.push(tag)
    for (const label of groups) {
      m[label + '有效'] = (m[label + '有效'] ?? 0) + 1
      m[label + '答对'] = (m[label + '答对'] ?? 0) + won
    }
  }
  m.平均信心 = count ? Math.round(m.平均信心 / count) : 0
  return m
}

// An observation-only round has no account decisions. A normal full round of
// watch orders still counts as a deliberate decision to remain out of the market.
export const hasAccountDecision = (row: Pick<WalkRow, 'decisions'>) => row.decisions.some((d) => !d.feedback)

function walkMetrics(rows: WalkRow[]): Metrics {
  const m: Metrics = { ...empty.walk, 题数: rows.length }
  for (const { decisions, summary } of rows) {
    if (summary.trades.length) m.有买入++
    if (summary.holding) m.期末持仓++
    if (summary.change > 0) m.盈利轮次++
    if (summary.change < 0) m.亏损轮次++
    for (const [i, { action, fills }] of decisions.entries()) {
      // A replay day's action is only its first trade. Count every sale once.
      if (fills) {
        m.主动卖出 += fills.filter(fill => fill.action === 'sell').length
        continue
      }
      const { blocked } = summary.steps[i]
      if (action === 'buy' && blocked) m.买入未成交++
      if (action === 'stop' || action === 'take' || action === 'sell') {
        m[actionText[action]]++
        if (blocked) m.离场未成交++
      }
    }
  }
  const responses = planResponses(rows)
  for (const action of ['stop', 'take'] as const) {
    const { held, filled, blocked } = responses[action]
    const prefix = actionText[action] + '触线'
    m[prefix + '持有'] = held
    m[prefix + '离场'] = filled + blocked
    m[prefix + '未成交'] = blocked
  }
  return m
}

// The caller supplies local training day IDs. Calendar arithmetic on these date-only
// strings avoids shifting the bounds on daylight-saving transitions.
function daysAgo(today: string, n: number) {
  const d = new Date(today)
  d.setUTCDate(d.getUTCDate() - n)
  return d.toISOString().slice(0, 10)
}

// Apply the page's first-answer filter before calling this function, so that
// a repeat of an older case cannot become a new first answer inside the window.
export function growthSample(input: GrowthInput, firstOnly: boolean, scope: GrowthScope, today: string) {
  if (!today || !validRange({ start: today, end: '' })) return
  const { mode } = input
  function collect<T extends Scored | WalkRow>(items: T[], aggregate: (rows: T[]) => Metrics) {
    const rows = items.filter(({ day }) => day && day <= today && validRange({ start: day, end: '' }))
    let current: T[], previous: T[], start: string, end: string
    if (scope.kind === 'week') {
      start = daysAgo(today, 6)
      end = today
      const priorStart = daysAgo(today, 13)
      current = rows.filter((e) => e.day >= start)
      previous = rows.filter((e) => e.day >= priorStart && e.day < start)
    } else if (scope.kind === 'last' && Number.isSafeInteger(scope.count) && scope.count > 0) {
      rows.sort((a, b) => b.created - a.created)
      current = rows.slice(0, scope.count)
      previous = rows.slice(scope.count, scope.count * 2)
      // Changing time zones can put local day IDs out of chronological order.
      start = end = current[0]?.day
      for (const { day } of current) {
        if (day < start) start = day
        if (day > end) end = day
      }
    } else return
    if (!current.length) return
    const summary: GrowthSummary = { task: 'growth', mode, period: scope.kind, firstOnly, current: aggregate(current) }
    if (previous.length) summary.previous = aggregate(previous)
    if (!validGrowthMetrics(mode, summary.current) ||
        (summary.previous && !validGrowthMetrics(mode, summary.previous))) return
    return { start, end, summary }
  }
  // Exclude observations before choosing the two periods so they never displace
  // a regular walk in the last-N report or inflate its empty-account count.
  return input.mode === 'predict' ? collect(input.rows, predictMetrics) : collect(input.rows.filter(hasAccountDecision), walkMetrics)
}
