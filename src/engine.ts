import type { Bar, DateRange, Draft, Entry, Mode, Profile, Study, Tape, Training } from './types'

export const N = 60
export const tags = ['均线趋势', '量价关系', '支撑压力', 'K 线形态', '突破回踩', '技术指标']
export const horizons = [1, 3, 5, 10] as const
export const studyNames: Record<Study, string> = {
  VOL: '成交量 VOL',
  MARKET: '大盘成交额',
  MACD: 'MACD',
  RSI: 'RSI',
}
export const allStudies = Object.keys(studyNames) as Study[]
export const boardNames = {
  main: '沪深主板',
  chinext: '创业板',
  star: '科创板',
  bse: '北交所',
  index: '指数',
}
export const modeNames = {
  all: '随机练习',
  stock: '个股练习',
  index: '大盘练习',
  new: '未练新题',
  wrong: '错题重练',
  stars: '我的收藏',
  main: boardNames.main,
  chinext: boardNames.chinext,
  star: boardNames.star,
  bse: boardNames.bse,
}
export const emptyDraft = (): Draft => ({ tags: [], confidence: 70, note: '' })

export function hasDraft(draft: Draft) {
  return !!(draft.direction || draft.tags.length || draft.note || draft.confidence !== emptyDraft().confidence)
}

export function inProgress(t: Training) {
  const w = t.walk
  return !!t.drawings?.length || hasDraft(t.draft) || !!(w && (w.decisions.length || w.action || w.note ||
    w.take || w.stop || w.size || w.expected || w.locked || w.response || w.reason || w.observing || w.live))
}

// Use the trading date at T, independent of both the chart's first day and the selected horizon.
export const judgmentDate = (t: Tape) => t.bars[N - 1][0]
export function inDateRange(t: Tape, range?: DateRange) {
  if (!range) return true
  const day = judgmentDate(t)
  return (!range.start || day >= range.start) && (!range.end || day <= range.end)
}

export function validRange({ start, end }: DateRange) {
  const valid = (s: string) =>
    s === '' ||
    (typeof s === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(s) &&
      Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString().slice(0, 10) === s)
  return valid(start) && valid(end) && (!start || !end || start <= end)
}

export function initial(firstId: string): Profile {
  return {
    entries: [],
    stars: [],
    prefs: { goal: 10, practice: 'walk', horizon: 5, dark: false, averages: [5, 10, 20, 60], studies: [...allStudies] },
    training: { mode: 'all', id: firstId, draft: emptyDraft(), seen: [firstId] },
  }
}

// Older profiles only recorded a single study. Show the complete stack when upgrading.
export function restorePreferences(saved: Profile['prefs'], bank?: Tape[]) {
  const { study, ...rest } = saved as Profile['prefs'] & { study?: Study }
  const range = rest.dateRange
  if (range && (!validRange(range) || (bank && !bank.some((t) => inDateRange(t, range))))) {
    delete rest.dateRange
  }
  return {
    ...rest,
    studies: Array.isArray(saved.studies)
      ? allStudies.filter((key) => saved.studies.includes(key))
      : [...allStudies],
  }
}

export function dayId(d = new Date()) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}

export function streak(entries: Pick<Entry, 'day'>[], now = new Date()) {
  const days = new Set(entries.map((e) => e.day))
  const d = new Date(now)
  if (!days.has(dayId(d))) d.setDate(d.getDate() - 1)
  let count = 0
  while (days.has(dayId(d))) {
    count++
    d.setDate(d.getDate() - 1)
  }
  return count
}

export function evaluate(t: Tape, e: Pick<Entry, 'horizon' | 'direction'>) {
  const start = t.bars[N - 1][4],
    end = t.bars[N - 1 + e.horizon][4]
  const change = (end / start - 1) * 100
  const outcome: 'flat' | 'win' | 'loss' =
    end === start ? 'flat' : end > start === (e.direction === 'up') ? 'win' : 'loss'
  return { outcome, change, start, end }
}

export type Scored = Entry & ReturnType<typeof evaluate> & { tape: Tape }
export function score(entries: Entry[], bank: Map<string, Tape>): Scored[] {
  return entries.flatMap((e) => {
    const tape = bank.get(e.caseId)
    return tape ? [{ ...e, tape, ...evaluate(tape, e) }] : []
  })
}

export function stats(rows: Scored[]) {
  const valid = rows.filter((e) => e.outcome !== 'flat')
  const wins = valid.filter((e) => e.outcome === 'win').length
  const rate = valid.length ? Math.round((wins * 100) / valid.length) : null
  return { wins, count: valid.length, rate, label: rate === null ? '—' : rate + '%' }
}

// Scores are newest first. A win at T+1 must not clear a T+5 mistake.
export function pendingReviews(scores: Scored[]) {
  const seen = new Set<string>()
  const pending = new Map<string, Scored>()
  for (const e of scores) {
    const key = e.caseId + '/' + e.horizon
    if (seen.has(key)) continue
    seen.add(key)
    if (e.outcome === 'loss' && !pending.has(e.caseId)) pending.set(e.caseId, e)
  }
  return pending
}

export function groups(bank: Tape[], scores: Scored[], stars: string[], range?: DateRange, walks: { caseId: string }[] = [], revealed: string[] = []) {
  if (range) bank = bank.filter((t) => inDateRange(t, range))
  const done = new Set([...scores, ...walks].map((s) => s.caseId).concat(revealed))
  const pending = pendingReviews(scores)
  return {
    all: bank,
    main: bank.filter((t) => t.board === 'main'),
    chinext: bank.filter((t) => t.board === 'chinext'),
    star: bank.filter((t) => t.board === 'star'),
    bse: bank.filter((t) => t.board === 'bse'),
    stock: bank.filter((t) => t.kind === 'stock'),
    index: bank.filter((t) => t.kind === 'index'),
    new: bank.filter((t) => !done.has(t.id)),
    wrong: bank.filter((t) => pending.has(t.id)),
    stars: bank.filter((t) => stars.includes(t.id)),
  }
}

// Walk a shuffled round before recycling any member. New cases come first in mixed practice.
export function draw(pool: Tape[], mode: Mode, profile: Profile, rng = Math.random) {
  if (!pool.length) return
  const { id, seen } = profile.training
  const currentRound = mode === profile.training.mode ? seen : []
  const other = pool.length > 1 ? pool.filter((t) => t.id !== id) : pool
  const unseen = other.filter((t) => !currentRound.includes(t.id))
  const next = unseen.length ? unseen : other
  const done = new Set([...profile.entries, ...(profile.walks ?? [])].map((e) => e.caseId).concat(profile.revealed ?? []))
  const fresh =
    mode === 'all' || mode === 'stock' || mode in boardNames ? next.filter((t) => !done.has(t.id)) : []
  const candidates = fresh.length ? fresh : next
  const pick = candidates[Math.floor(rng() * candidates.length)]
  return { mode, id: pick.id, draft: emptyDraft(), seen: [...(unseen.length ? currentRound : []), pick.id] }
}

export function drawTraining(pools: ReturnType<typeof groups>, mode: Mode, profile: Profile, scores: Scored[]) {
  const target = draw(pools[mode], mode, profile) ?? draw(pools.all, 'all', profile)
  if (!target) return
  const retryPeriod = target.mode === 'wrong' ? pendingReviews(scores).get(target.id)?.horizon : undefined
  return { ...target, retryPeriod }
}

export function changeRange(profile: Profile, range: DateRange | undefined, bank: Tape[], scores: Scored[], rangeKey: 'walkRange' | 'dateRange' = 'dateRange') {
  if (range && !validRange(range)) return profile
  const pools = groups(bank, scores, profile.stars, range, profile.walks, profile.revealed)
  if (!pools.all.length) return profile
  const { training } = profile
  const next = {
    ...profile,
    prefs: { ...profile.prefs, [rangeKey]: range },
    training: { ...training, seen: [training.id] },
  }
  if (!training.resultId && !inProgress(training)) {
    next.training = drawTraining(pools, training.mode, next, scores)!
  }
  return next
}

export function anonymize(bars: Bar[]) {
  const first = bars[0][4]
  const baseVolume = bars.slice(0, N).reduce((n, b) => n + b[5], 0) / N || 1
  return bars.map(
    ([_, o, h, l, c, v]): Bar => [
      '',
      (o / first) * 100,
      (h / first) * 100,
      (l / first) * 100,
      (c / first) * 100,
      v / baseVolume,
    ],
  )
}
export const signed = (value: number) => (value > 0 ? '+' : '') + value.toFixed(2) + '%'
export const changeClass = (v: number) => (v > 0 ? 'red' : v < 0 ? 'green' : 'muted')
export const dirText = (d: Entry['direction']) => (d === 'up' ? '看涨' : '看跌')
export const statusText = { win: '判断正确', loss: '判断错误', flat: '收盘持平' }

export function movingAverage(series: number[], period: number) {
  return series.map((_, i) =>
    i + 1 < period ? null : series.slice(i + 1 - period, i + 1).reduce((x, y) => x + y, 0) / period,
  )
}
export function indicators(prices: number[]) {
  const smooth = (data: number[], n: number) => {
    let ema = data[0]
    return data.map((p) => (ema += (2 * (p - ema)) / (n + 1)))
  }
  const slow = smooth(prices, 26)
  const dif = smooth(prices, 12).map((n, i) => n - slow[i])
  const dea = smooth(dif, 9)
  const macd = dif.map((v, i) => 2 * (v - dea[i]))
  let gain = 0,
    loss = 0
  const rsi = prices.map((v, i) => {
    if (!i) return null
    const delta = v - prices[i - 1]
    gain = (i > 14 ? (gain * 13) / 14 : gain) + Math.max(0, delta) / 14
    loss = (i > 14 ? (loss * 13) / 14 : loss) + Math.max(0, -delta) / 14
    return i < 14 ? null : gain + loss === 0 ? 50 : (gain / (gain + loss)) * 100
  })
  return { dif, dea, macd, rsi }
}
