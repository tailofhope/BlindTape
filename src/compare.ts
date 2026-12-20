import type { Bar, Board, DateRange, Tape } from './types'
import { N, inDateRange } from './engine.ts'
import { comparisonData, marketDates } from './context.ts'
import { deltaPct } from './quotes.ts'
import { hasIntraday } from './intraday.ts'

type LegacyLine = 'close' | 'high'
export type PickIndex = 0 | 1 | 2 | 3
export type Choice = { pick: PickIndex; reason: string }
export type CompareDraft = { groupId: string; line?: LegacyLine; first?: Choice; pick?: PickIndex; reason: string }
export type CompareEntry = {
  id: string; groupId: string; line?: LegacyLine; first: Choice; second: Choice; created: number; day: string
}
export type CompareGroup = { id: string; theme: string; tapes: Tape[] }
export type CompareSession = { draft: CompareDraft; mode: string; seen: string[]; resultId?: string }
export type RawGroup = [string, string, [string, string, Board, number[][]][]]

export const comparisons: CompareGroup[] = comparisonData.groups.map(([day, theme, rows]) => {
  const start = marketDates.indexOf(day) - N + 1
  const id = day + '/' + rows.map(([symbol]) => symbol).join('-')
  return {
    id, theme, tapes: rows.map(([symbol, name, board, data]) => ({
      id: id + '/' + symbol, theme, symbol, name, board, kind: 'stock',
      bars: data.map((row, i) => [marketDates[start + i], ...row] as Bar),
      warmup: [], warmupVolume: [],
    })),
  }
})
export const byGroup = new Map(comparisons.map(g => [g.id, g]))
export const compareThemes = ['放量突破', '同行对照', '缩量回踩', '冲高回落', '超跌反弹', '箱体震荡', '放量下破']
export const compareModes = ['综合对照', ...compareThemes, '分时对照']
export const comparePool = (mode: string, range?: DateRange) =>
  comparisons.filter(g => inDateRange(g.tapes[0], range) && (mode === compareModes[0] || g.theme === mode ||
    (mode === '分时对照' && g.tapes.every(t => hasIntraday(t.symbol, t.bars[N][0])))))

// Score only after both selections. All three closes use the same starting
// price, including for the opening revision. Ties match the displayed precision.
export function strengthRows(group: CompareGroup) {
  const rows = group.tapes.map(({ bars }) => {
    const base = bars[N - 1][4], next = bars[N]
    const cumulative = bars.slice(N, N + 3).map(b => Number(deltaPct(b[4], base).toFixed(2)) || 0)
    return {
      cumulative, gap: deltaPct(next[1], base), change: deltaPct(next[4], base),
      move: deltaPct(next[4], next[1]),
    }
  })
  return rows.map(row => ({
    ...row, rank: 1 + rows.filter(other => other.cumulative[2] > row.cumulative[2]).length,
  }))
}

export function isHit(rows: ReturnType<typeof strengthRows>, pick: PickIndex) {
  if (pick === 3) return rows.every(row => row.cumulative[2] <= 0)
  return rows[pick].rank === 1 && rows[pick].cumulative[2] > 0
}

// Keep old records available without assigning them a new score retrospectively.
export const isLegacy = (entry: CompareEntry) => entry.line !== undefined
const validLine = (line?: LegacyLine) => line === undefined || line === 'high' || line === 'close'

const validPick = (n: unknown) => Number.isInteger(n) && Number(n) >= 0 && Number(n) <= 3
const validChoice = (c: Choice) => c && validPick(c.pick) && typeof c.reason === 'string' &&
  !!c.reason.trim() && c.reason.length <= 160
export function validComparison(e: CompareEntry) {
  return !!e && typeof e.id === 'string' && byGroup.has(e.groupId) && validLine(e.line) &&
    validChoice(e.first) && validChoice(e.second) && Number.isSafeInteger(e.created) && typeof e.day === 'string'
}
export function validSession(s: CompareSession, entries: CompareEntry[]) {
  const d = s?.draft
  return d && byGroup.has(d.groupId) && compareModes.includes(s.mode) && Array.isArray(s.seen) &&
    validLine(d.line) && (!d.first || validChoice(d.first)) && (d.pick === undefined || validPick(d.pick)) &&
    typeof d.reason === 'string' && d.reason.length <= 160 &&
    (!s.resultId || entries.some(e => e.id === s.resultId && e.groupId === d.groupId))
}
export function hasSelection(s?: CompareSession) {
  return !!s && (s.draft.pick !== undefined || !!s.draft.first || !!s.draft.reason.trim())
}
export function lockChoice(d: CompareDraft) {
  if (d.pick === undefined) return
  const choice = { pick: d.pick, reason: d.reason.trim() }
  if (validChoice(choice)) return choice
}
export function drawComparison(
  mode: string, range: DateRange | undefined, entries: CompareEntry[], current?: CompareSession, rng = Math.random,
): CompareSession | undefined {
  const pool = comparePool(mode, range)
  if (!pool.length) return
  const seen = mode === current?.mode ? current.seen : []
  const done = new Set(entries.map(e => e.groupId))
  const others = pool.length > 1 ? pool.filter(g => g.id !== current?.draft.groupId) : pool
  const pending = others.filter(g => !seen.includes(g.id))
  const fresh = pending.filter(g => !done.has(g.id))
  const choices = fresh.length ? fresh : pending.length ? pending : others
  const groupId = choices[Math.floor(rng() * choices.length)].id
  return {
    mode, seen: [...(pending.length ? seen : []), groupId],
    draft: { groupId, reason: '' },
  }
}
