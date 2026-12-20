import { N, draw, emptyDraft, judgmentDate } from './engine.ts'
import { estimatedLimitUp } from './limitUp.ts'
import { auctionAt, hasIntraday } from './intraday.ts'
import { byGroup } from './compare.ts'
import type { Profile, Tape, Training } from './types'

export const drills = {
  first: '首板次日',
  divergence: '强势分歧',
  turn: '弱转强',
  accelerate: '高位加速',
  second: '二次冲高',
  breakout: '放量突破',
  pullback: '缩量回踩',
  reversal: '冲高回落',
  bounce: '超跌反弹',
  box: '箱体震荡',
  breakdown: '放量下破',
  minute: '分时回放',
  auction: '竞价观察',
} as const
export type Drill = keyof typeof drills
export const drillKeys = Object.keys(drills) as Drill[]

// The five event-based drills describe observable setups, never what happened next.
export function setups(t: Tape): Drill[] {
  if (t.kind !== 'stock') return []
  const bars = t.bars.slice(0, N)
  const [prev, last] = bars.slice(-2)
  const move = last[4] / prev[4] - 1
  const peak = Math.max(...bars.slice(-21, -1).map(b => b[2]))
  const vol = bars.slice(-6, -1).reduce((n,b) => n + b[5], 0) / 5
  const out = drillKeys.filter(k => drills[k] === t.theme)
  if (estimatedLimitUp(t, last, prev[4]) && !bars.slice(-6, -1).some((b, i) =>
    estimatedLimitUp(t, b, bars[N - 7 + i][4]))) out.push('first')
  if (prev[4] / bars[N - 7][4] >= 1.08 && (move <= 0 || last[2] / last[4] >= 1.03)) out.push('divergence')
  if (prev[4] < bars[N - 3][4] && last[4] > prev[2] && last[5] > prev[5]) out.push('turn')
  if (prev[4] / bars[N - 12][4] >= 1.1 && move > .04 && last[5] > vol) out.push('accelerate')
  const prior = Math.max(...bars.slice(-31, -6).map(b => b[2]))
  if (move > .025 && last[2] >= Math.max(prior, peak) * .98 &&
    Math.min(...bars.slice(-6, -1).map(b => b[3])) <= prior * .92) out.push('second')
  return out
}

export function hasFullReplay(t: Tape) {
  return t.kind === 'stock' && t.bars.length >= N + 10 && t.bars.slice(N, N + 10).every(b => hasIntraday(t.symbol, b[0]))
}

export function drillPools(tapes: Tape[], fullReplay = false) {
  const pools = Object.fromEntries(drillKeys.map(k => [k, [] as Tape[]])) as Record<Drill, Tape[]>
  for (const t of tapes) {
    for (const d of setups(t)) pools[d].push(t)
    if (t.kind === 'stock') {
      // Coverage, never the price or size of a future trade, determines replay availability.
      const day = t.bars[N][0]
      if (fullReplay ? hasFullReplay(t) : hasIntraday(t.symbol, day)) pools.minute.push(t)
      if (auctionAt(t.symbol, day) !== undefined) pools.auction.push(t)
    }
  }
  return pools
}
export function drawDrill(pool: Tape[], drill: Drill, p: Profile): Training | undefined {
  const seen = p.training.drill === drill ? p.training.seen : []
  const pick = draw(pool, 'stock', { ...p, training: { ...p.training, seen } })
  if (pick) return { ...pick, drill }
}

// Include partial walks and other modes, even abandoned opening previews.
export function unseenCases(source: Tape, bank: Tape[], profile: Profile, lookup: Map<string, Tape>) {
  const seen = new Set([source.id, ...(profile.revealed ?? []), ...profile.entries.map(e => e.caseId),
    ...(profile.walks ?? []).map(e => e.caseId), ...(profile.comparisons ?? []).map(e => e.groupId)])
  if (profile.compare?.draft.first) seen.add(profile.compare.draft.groupId)
  const windows: Tape[] = []
  for (const id of seen) {
    const t = lookup.get(id)
    if (t) windows.push(t)
    const g = byGroup.get(id)
    if (g) windows.push(...g.tapes)
  }
  return bank.filter(t => t.theme === source.theme && t.kind === source.kind && !seen.has(t.id) &&
    !windows.some(o => t.symbol === o.symbol && judgmentDate(t) <= o.bars.at(-1)![0] &&
      t.bars.at(-1)![0] >= o.bars[0][0]))
}

function features(t: Tape) {
  const b = t.bars.slice(0, N), last = b[N - 1]
  const top = Math.max(...b.slice(-21,-1).map(x => x[2]))
  const vol = b.slice(-6,-1).reduce((a,x) => a + x[5],0) / 5
  return [last[4] / b[N-2][4] * 25, last[4] / b[N-6][4] * 10, last[4] / top * 10,
    Math.log1p(last[5] / (vol || 1)), (last[2] - last[3]) / last[4] * 15]
}
export function similarCase(source: Tape, bank: Tape[], profile: Profile, lookup: Map<string, Tape>): Training | undefined {
  const base = features(source)
  const candidates = unseenCases(source, bank, profile, lookup).map(t => ({
    t, distance: features(t).reduce((s,x,i) => s + (x - base[i]) ** 2, 0),
  }))
  const pick = candidates.sort((a,b) => a.distance - b.distance)[0]?.t
  if (pick) return { id: pick.id, draft: emptyDraft(), mode: 'all', seen: [pick.id] }
}
