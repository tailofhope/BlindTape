import type { Bar, Direction } from './types'
import { N as CUT, horizons, indicators, tags as reasons } from './engine.ts'

function mean(bars: Bar[], column: 4 | 5) {
  return bars.reduce((sum, bar) => sum + bar[column], 0) / bars.length
}

function change(value: number, base: number) {
  const pct = ((value - base) / base) * 100
  if (Math.abs(pct) < 1e-9) return '0.00%'
  if (Math.abs(pct) < 0.005) return pct > 0 ? '微涨（不足 0.01%）' : '微跌（不足 0.01%）'
  return (pct > 0 ? '+' : '') + pct.toFixed(2) + '%'
}

// Match the chart's price scale. Warm-up prices seed the oscillators only.
function momentum(bars: Bar[], warmup: number[]) {
  const first = bars[0][4]
  return indicators([...warmup, ...bars.map((b) => b[4])].map((c) => (c / first) * 100))
}

function observe(known: Bar[], tags: string[], warmup: number[]) {
  const [, open, high, low, close, volume] = known[CUT - 1]
  const prior = known.slice(-21, -1)
  const top = Math.max(...prior.map((b) => b[2]))
  const bottom = Math.min(...prior.map((b) => b[3]))
  const nearTop = Math.abs(close - top) <= Math.abs(close - bottom)
  const avgVol = mean(prior.slice(-5), 5)
  const ratio = avgVol > 0 ? volume / avgVol : null
  const volText =
    ratio === null ? '此前 5 日均量为零，无法比较量能' : `成交量为此前 5 日均量的 ${ratio.toFixed(2)} 倍`
  const ma5 = mean(known.slice(-5), 4)
  const ma20 = mean(known.slice(-20), 4)
  const day = change(close, prior[19][4])
  const week = change(close, prior[15][4])
  const slope = change(ma5, mean(prior.slice(-5), 4))
  const offset = change(close, ma20)
  const { rsi, macd } = momentum(known, warmup)
  const strength = rsi.at(-1)!.toFixed(1)
  const bar = macd.at(-1)!
  const histogram = bar > 0 ? '为正' : bar < 0 ? '为负' : '为零'
  const range = high - low
  const share = (n: number) => (range ? Math.round((n / range) * 100) + '%' : '无振幅')
  const upper = share(high - Math.max(open, close))
  const lower = share(Math.min(open, close) - low)
  const body = share(Math.abs(open - close))
  const candle = open === close ? '开收持平' : open < close ? '收阳' : '收阴'
  const fromTop = change(close, top)
  const fromBottom = change(close, bottom)
  const breakout =
    close > top
      ? '收盘突破此前 20 日高点'
      : close < bottom
        ? '收盘跌破此前 20 日低点'
        : high > top && low < bottom
          ? '盘中越过此前 20 日高低点，收盘回到区间内'
          : high > top
            ? '盘中冲过此前 20 日高点，收盘回落至区间内'
            : low < bottom
              ? '盘中跌破此前 20 日低点，收盘回到区间内'
              : '全天仍在此前 20 日高低点之间'
  const focus =
    tags.find((tag) => reasons.includes(tag)) ??
    (high > top || low < bottom
      ? '突破回踩'
      : ratio !== null && (ratio > 1.5 || ratio < 0.7)
        ? '量价关系'
        : '均线趋势')
  const facts: Record<string, string> = {
    均线趋势: `收盘相对 MA5 为 ${change(close, ma5)}，相对 MA20 为 ${offset}。MA5 较前日 ${slope}。`,
    量价关系: `判断日涨跌幅 ${day}，${volText}。近 5 日累计 ${week}。`,
    支撑压力: `以此前 20 日高低点为界，判断日收盘相对上沿为 ${fromTop}，相对下沿为 ${fromBottom}。`,
    'K 线形态': range
      ? `判断日${candle}，实体占全天高低价差的 ${body}，上影占 ${upper}，下影占 ${lower}。收盘较前日 ${day}。`
      : `判断日开高低收相同，没有实体和影线。收盘较前日 ${day}，${volText}。`,
    突破回踩: `判断日${breakout}，${volText}。`,
    技术指标: `判断日 RSI(14) 为 ${strength}，MACD 柱${histogram}。近 5 日收盘累计变动 ${week}。`,
  }
  const metrics = {
    复盘重点: focus,
    判断日涨跌幅: day,
    近5日涨跌幅: week,
    判断日量相对此前5日均量: ratio === null ? '无法比较' : ratio.toFixed(2) + ' 倍',
    收盘相对MA5: change(close, ma5),
    收盘相对MA20: offset,
    MA5日变动: slope,
    RSI14: strength,
    MACD柱: histogram,
    收盘相对此前20日最高: fromTop,
    收盘相对此前20日最低: fromBottom,
    区间表现: breakout,
    阴阳: candle,
    实体占比: body,
    上影占比: upper,
    下影占比: lower,
  }
  return { focus, before: facts[focus], metrics, avgVol, nearTop, top, bottom, high, low, close }
}

// Keep the blind input separate from the review, even when the tape contains future bars.
export function predictionMetrics(bars: Bar[], warmup: number[] = []) {
  if (bars.length < CUT) throw new RangeError('预测需要 60 根已知日线')
  const { 复盘重点, ...metrics } = observe(bars.slice(0, CUT), [], warmup).metrics
  return metrics
}

function path(future: Bar[], base: number) {
  const high = Math.max(...future.map((b) => b[2]))
  const low = Math.min(...future.map((b) => b[3]))
  const highDay = future.findIndex((b) => b[2] === high) + 1
  const lowDay = future.findIndex((b) => b[3] === low) + 1
  const peak = change(high, base)
  const trough = change(low, base)
  const end = change(future[future.length - 1][4], base)
  const highText = `第 ${highDay} 日最高 ${peak}`
  const lowText = `第 ${lowDay} 日最低 ${trough}`
  // A daily bar doesn't tell us which extreme was reached first.
  const route =
    highDay === lowDay
      ? `最高 ${peak} 和最低 ${trough} 均出现在第 ${highDay} 日`
      : highDay < lowDay
        ? `${highText}，${lowText}`
        : `${lowText}，${highText}`
  const after =
    future.length === 1
      ? `相对判断日收盘，次日开盘 ${change(future[0][1], base)}，最高 ${peak}，最低 ${trough}，收盘 ${end}。`
      : `相对判断日收盘，${route}，期末收盘 ${end}。`
  return {
    after,
    metrics: {
      期末涨跌幅: end,
      期间最高相对判断日收盘: peak,
      期间最低相对判断日收盘: trough,
      验证期收盘高于判断价: `${future.filter((b) => b[4] > base).length} 日`,
      验证期收盘低于判断价: `${future.filter((b) => b[4] < base).length} 日`,
      最高首次出现日: `第 ${highDay} 日`,
      最低首次出现日: `第 ${lowDay} 日`,
    },
  }
}

function verify(signal: ReturnType<typeof observe>, known: Bar[], future: Bar[], up: boolean, warmup: number[]) {
  const { focus, nearTop, top, bottom, high, low, avgVol } = signal
  const compare = (price: number, ref: number) => (up ? price > ref : price < ref)
  const side = up ? '高于' : '低于'
  const view = up ? '看涨' : '看跌'
  const n = future.length
  const end = future[n - 1][4]
  const check = (test: (b: Bar, i: number) => boolean, subject: string, predicate: string, tip: string) => {
    const hits = future.filter(test).length
    const phrase =
      n === 1
        ? `次日${subject}${hits ? '' : '未'}`
        : hits === 0
          ? `随后 ${n} 日${subject}均未`
          : hits === n
            ? `随后 ${n} 日${subject}均`
            : `随后 ${n} 日有 ${hits} 日${subject}`
    const fact = phrase + predicate
    if (!hits && compare(end, signal.close)) return `方向正确，但${fact}。复练时分开记录方向和信号是否兑现。`
    if (hits === n && compare(signal.close, end))
      return `${fact}，期末却${up ? '下跌' : '上涨'}。复练时对照信号出现时与判断日的收盘价。`
    return `${fact}。${tip}`
  }
  if (focus === '量价关系') {
    if (avgVol <= 0) return '此前五日没有有效的成交量参照。复练时换用价格区间，检查收盘能否越过判断日高低点。'
    const previous = (i: number) => (i ? future[i - 1][4] : signal.close)
    const opposite = future.filter((b, i) => compare(previous(i), b[4]))
    return check(
      (b, i) => b[5] > avgVol && compare(b[4], previous(i)),
      '',
      `出现“${up ? '上涨' : '下跌'}且成交量高于判断日前 5 日均量”`,
      opposite.length
        ? `${up ? '下跌' : '上涨'}日的平均成交量为同一基准的 ${(mean(opposite, 5) / avgVol).toFixed(2)} 倍。`
        : '复练时把单日放量与后续量价配合分开记录。',
    )
  }
  if (focus === '支撑压力' || focus === '突破回踩') {
    const oneEdge = high > top !== low < bottom
    const upper = focus === '突破回踩' && oneEdge ? high > top : nearTop
    return check(
      (b) => compare(b[4], upper ? top : bottom),
      '收盘',
      `${side}原区间${upper ? '上' : '下'}沿`,
      '复练时固定这条线，区分盘中穿越和收盘确认。',
    )
  }
  if (focus === 'K 线形态') {
    return check(
      (b) => compare(b[4], up ? high : low),
      '收盘',
      `${side}判断日最${up ? '高' : '低'}价`,
      `下次${view}时，比较方向猜对与收盘越过整根 K 线的差别。`,
    )
  }
  const series = [...known, ...future]
  if (focus === '技术指标') {
    const { rsi, macd } = momentum(series, warmup)
    const first = warmup.length + CUT
    return check(
      (_, i) => compare(rsi[first + i]!, 50) && compare(macd[first + i], 0),
      '',
      `出现“RSI(14) ${side} 50 且 MACD 柱为${up ? '正' : '负'}”`,
      '再看两项指标同步时，收盘价能否跟上。',
    )
  }
  return check(
    (b, i) => {
      const stop = CUT + i + 1
      const avg = mean(series.slice(stop - 5, stop), 4)
      return Math.abs(b[4] - avg) > 1e-9 && compare(b[4], avg)
    },
    '收盘',
    `${side}当天 MA5`,
    `下次${view}时，把价格相对均线的位置与均线自身方向分开核对。`,
  )
}

export function analyze(
  bars: Bar[],
  horizon: number,
  direction: Direction,
  tags: string[],
  warmup: number[] = [],
) {
  if (!horizons.some((n) => n === horizon) || bars.length < CUT + horizon) {
    throw new RangeError('复盘需要 60 根已知日线和完整的验证区间')
  }
  const known = bars.slice(0, CUT)
  const future = bars.slice(CUT, CUT + horizon)
  const signal = observe(known, tags, warmup)
  const outcome = path(future, signal.close)
  return {
    before: signal.before,
    after: outcome.after,
    lesson: verify(signal, known, future, direction === 'up', warmup),
    metrics: { ...signal.metrics, 验证周期: `${horizon} 个交易日`, ...outcome.metrics },
  }
}
