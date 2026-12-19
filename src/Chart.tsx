import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Maximize2,
  PencilRuler,
  Pin,
  RefreshCw,
  SlidersHorizontal,
  Star,
} from 'lucide-react'
import { N, allStudies, boardNames, changeClass, signed, studyNames } from './engine.ts'
import { quotes, type Quotes } from './quotes.ts'
import type { Preferences, Study, Tape } from './types'
import { Menu, Modal } from './ui.tsx'
import { ChartGuide, type Lesson } from './ChartGuide.tsx'
import { DrawingBar, DrawingLayer, useDrawingTools, type DrawingTools } from './DrawingTools.tsx'
import { patterns } from './patterns.ts'
import { toolNames, type Drawing, type Tool } from './drawings.ts'
import './dailyChart.css'
import './chartTools.css'

const colors: Record<number, string> = {
  5: 'var(--ma5)',
  10: 'var(--ma10)',
  20: 'var(--ma20)',
  60: 'var(--ma60)',
}
const fixed = (v: number | null) => (v === null ? '—' : v.toFixed(2))
const precision = (v: number) => (Math.abs(v) > 0 && Math.abs(v) < 0.005 ? v.toFixed(4) : fixed(v))
const rate = (v: number) =>
  Math.abs(v) > 0 && Math.abs(v) < 0.005 ? (v > 0 ? '+' : '') + precision(v) + '%' : signed(v)
const lots = (v: number | null) =>
  v === null
    ? '—'
    : v >= 1e8
      ? (v / 1e8).toFixed(2) + ' 亿手'
      : v >= 1e4
        ? (v / 1e4).toFixed(v < 1e5 ? 2 : 1) + ' 万手'
        : v.toLocaleString('zh-CN') + ' 手'
const line = (series: (number | null)[], x: (i: number) => number, y: (v: number) => number) =>
  series.flatMap((v, i) => (v === null ? [] : [x(i) + ',' + y(v)])).join(' ')
const toggle = <T,>(a: T[], n: T) => (a.includes(n) ? a.filter((i) => i !== n) : [...a, n])
const rel = (i: number) => (i === N - 1 ? 'T' : i > N - 1 ? 'T+' + (i - N + 1) : 'T−' + (N - 1 - i))
type Trade = { day: number; action: 'buy' | 'sell' }
const tradeName = { buy: '模拟买入', sell: '模拟卖出' }
const tradeLabel = ({ day, action }: Trade, open: number) =>
  `T+${day} 开盘${tradeName[action]} ${fixed(open)}`

type ChartProps = {
  drawings?: Drawing[]
  sketch: (items: Drawing[]) => void
  tape: Tape
  reveal: number
  walk?: {
    total: number
    complete: boolean
    marks: Trade[]
    focus?: { day: number }
    levels?: { stop?: number; take?: number }
  }
  prefs: Preferences
  setPrefs: (v: Partial<Preferences>) => void
  starred: boolean
  star: () => void
  skip?: () => void
}

type Learn = (lesson?: Lesson, average?: number) => void
function ChartOptions({ prefs, setPrefs, learn }: Pick<ChartProps, 'prefs' | 'setPrefs'> & { learn: Learn }) {
  return (
    <Menu
      label="图表指标设置"
      className="plain small indicator-button"
      button={
        <>
          <SlidersHorizontal size={16} />
          指标
        </>
      }
    >
      {(close) => (
        <>
          <div className="row between">
            <strong>主图均线</strong>
            <button className="reset-studies" onClick={() => { close(); learn('MA') }}>
              <BookOpen size={14} />指标图解
            </button>
          </div>
          <div className="checks">
            {[5, 10, 20, 60].map((n) => (
              <button
                key={n}
                aria-pressed={prefs.averages.includes(n)}
                onClick={() => setPrefs({ averages: toggle(prefs.averages, n).sort((a, b) => a - b) })}
              >
                <i style={{ background: colors[n] }} />
                MA{n}
                {prefs.averages.includes(n) && <Check size={15} />}
              </button>
            ))}
          </div>
          <strong>叠加大盘走势</strong>
          <div className="checks">
            {(['sh', 'sz'] as const).map((k) => (
              <button
                key={k}
                aria-pressed={prefs.benchmark === k}
                onClick={() => setPrefs({ benchmark: prefs.benchmark === k ? undefined : k })}
              >
                {k === 'sh' ? '上证综指' : '深证成指'}
                {prefs.benchmark === k && <Check size={15} />}
              </button>
            ))}
          </div>
          <div className="row between">
            <strong>副图 · 可多选</strong>
            <button className="reset-studies" onClick={() => setPrefs({ studies: [...allStudies] })}>
              全部显示
            </button>
          </div>
          <div className="checks">
            {allStudies.map((s) => (
              <button
                key={s}
                aria-pressed={prefs.studies.includes(s)}
                onClick={() => setPrefs({ studies: toggle(prefs.studies, s) })}
              >
                {studyNames[s]}
                {prefs.studies.includes(s) && <Check size={15} />}
              </button>
            ))}
          </div>
        </>
      )}
    </Menu>
  )
}

export function Chart({ tape, reveal, walk, prefs, setPrefs, starred, star, skip, drawings, sketch }: ChartProps) {
  const [expanded, expand] = useState(false)
  const [pin, lock] = useState<number | null>(null)
  const [hover, track] = useState<Marker | null>(null)
  const [lesson, learn] = useState<Lesson>(patterns[0])
  const [guideOpen, showGuide] = useState(false)
  const [average, focusAverage] = useState<number>()
  const data = useMemo(() => quotes(tape, reveal), [tape, reveal])
  const tools = useDrawingTools(drawings, data.bars.length, sketch)
  const begin = (tool?: Tool) => {
    lock(null)
    track(null)
    tools.begin(tool)
  }
  const currentPin = pin !== null && pin < data.bars.length ? pin : null
  const currentHover = hover && hover.i < data.bars.length ? hover : null
  const guideIndex = currentPin ?? currentHover?.i ?? data.bars.length - 1
  const showLesson: Learn = (topic, n) => {
    if (topic) {
      learn(topic)
      focusAverage(n)
      if (typeof topic === 'string' && !Object.hasOwn(toolNames, topic)) tools.reset()
    }
    showGuide(!!topic)
  }
  useLayoutEffect(() => {
    lock(null)
    track(null)
    tools.reset()
  }, [tape, reveal])
  const focus = walk?.focus
  // A row selection is a one-time request. Manual navigation owns the cursor afterwards.
  useLayoutEffect(() => {
    lock(focus && Number.isInteger(focus.day) ? N - 1 + Math.max(0, Math.min(focus.day, reveal)) : null)
  }, [focus])
  // A new candle in a walk reveals prices only. Identity and dates wait for review.
  const identified = walk ? walk.complete : reveal > 0
  const name = identified ? tape.name + ' ' + tape.symbol : '匿名行情'
  const kind = identified ? boardNames[tape.board] : tape.kind === 'index' ? '指数' : '个股'
  const guide = guideOpen && (
    <ChartGuide lesson={lesson} learn={showLesson} draw={begin} data={data} index={guideIndex}
      day={rel(guideIndex)} prefs={prefs} setPrefs={setPrefs} average={average} />
  )
  const controls = (
    <div className="row chart-actions">
      <button className="plain draw-toggle" aria-label="画线" title="画线" aria-pressed={tools.open}
        onClick={() => tools.open ? tools.close() : begin()}>
        <PencilRuler size={16} /><span>画线</span>
      </button>
      <button className="plain guide-toggle" aria-label="图解" title="盘面图解" aria-pressed={guideOpen}
        onClick={() => showGuide(!guideOpen)}>
        <BookOpen size={16} /><span>图解</span>
      </button>
      <ChartOptions prefs={prefs} setPrefs={setPrefs} learn={showLesson} />
      <button
        className={'icon ' + (starred ? 'starred' : '')}
        title={starred ? '取消收藏' : '收藏本题'}
        aria-label={starred ? '取消收藏' : '收藏本题'}
        onClick={star}
      >
        <Star />
      </button>
      {skip && (
        <button className="plain small change-tape" onClick={() => { expand(false); skip() }} aria-label="换一题" title="换一题">
          <RefreshCw size={16} />
          <span>换一题</span>
        </button>
      )}
      {!expanded && (
        <>
          <i className="vline" />
          <button className="icon" aria-label="放大图表" title="放大图表" onClick={() => expand(true)}>
            <Maximize2 />
          </button>
        </>
      )}
    </div>
  )
  const plot = (
    <Plot
      pin={currentPin}
      lock={lock}
      hover={currentHover}
      track={track}
      tools={tools}
      learn={showLesson}
      data={data}
      key={tape.id + reveal}
      tape={tape}
      reveal={reveal}
      walk={walk}
      identified={identified}
      prefs={prefs}
    />
  )
  return (
    <>
      <section className="card chart-card">
        <div className="row between chart-head">
          <div className="row chart-name">
            {!identified && <EyeOff className="eye" size={19} />}
            <h2>{name}</h2>
            <span className="symbol-type">{kind} · 日 K</span>
            {!identified && <span className="count muted">{N + reveal} 个交易日</span>}
          </div>
          {controls}
        </div>
        {plot}
        {expanded && (
          <Modal label={name + ' · 日 K'} wide onClose={() => expand(false)} className="expanded">
            {controls}
            <div className="expanded-body">
              <div className="expanded-plot">{plot}</div>
              {guide}
            </div>
          </Modal>
        )}
      </section>
      {!expanded && guide}
    </>
  )
}

type Readout = { data: Quotes; a: number }
function QuoteStrip({ data, a, learn }: Readout & { learn: Learn }) {
  const { prev, delta, percent, amplitude, volumeRatio, shChange, szChange, fiveDay, limitUp } = data.sessions[a]
  const [, open, high, low, close] = data.bars[a]
  const price = (v: number) => <b className={changeClass(v - prev)}>{fixed(v)}</b>
  return (
    <div className="quote-strip" aria-label={rel(a) + ' 行情快照'} data-session={a}>
      <div className={'quote-close ' + changeClass(delta)}>
        <div>
          <strong>{fixed(close)}</strong>
          {limitUp ? (
            <button className="limit-label" title="查看涨停标记说明" onClick={() => learn('limitUp')}>
              涨停（估算）
            </button>
          ) : <span>{data.bars.length === N && a === N - 1 ? '最新收盘' : rel(a) + ' 收盘'}</span>}
        </div>
        <div>
          <b>
            {delta > 0 ? '+' : ''}
            {precision(delta)}
          </b>
          <b>{rate(percent)}</b>
        </div>
      </div>
      <div className="quote-pairs">
        <div>
          <span>开盘</span>
          {price(open)}
          <span>昨收</span>
          <b>{fixed(prev)}</b>
        </div>
        <div>
          <span>最高</span>
          {price(high)}
          <span>最低</span>
          {price(low)}
        </div>
        <div>
          <span>成交量</span>
          <b>{lots(data.volume[a])}</b>
          <span title="当日成交量 ÷ 此前 5 个交易日的平均成交量">量比</span>
          <b>{fixed(volumeRatio)}</b>
        </div>
        <div className="indices">
          <span>上证</span>
          <b className={changeClass(shChange)}>{rate(shChange)}</b>
          <span>深成</span>
          <b className={changeClass(szChange)}>{rate(szChange)}</b>
        </div>
        <div className="range">
          <span>振幅</span>
          <b>{fixed(amplitude)}%</b>
          <span>近 5 日</span>
          <b className={changeClass(fiveDay)}>{rate(fiveDay)}</b>
        </div>
      </div>
    </div>
  )
}

type Box = { study: Study; start: number; top: number; base: number }
function PanelLabel({ data, a, panel, compact, learn }: { panel: Box; compact: boolean; learn: Learn } & Readout) {
  const { study, start } = panel
  const swatch = (n: number) => <i style={{ background: colors[n] }} />
  const title = studyNames[study] + '说明'
  return (
    <div className="sub-legend legend" style={{ top: start + 1 }} data-study={study}>
      <button className="study-link" aria-label={title} title={title} onPointerDown={(e) => e.stopPropagation()}
        onClick={() => learn(study)}>
        <strong>{study === 'VOL' ? '成交量' : study === 'MARKET' ? '大盘成交量' : study === 'RSI' ? 'RSI (14)' : 'MACD'}
          {study === 'MACD' && !compact && <small> (12, 26, 9)</small>}
        </strong>
      </button>
      {study === 'VOL' && (
        <>
          <b>{lots(data.volume[a])}</b>
          <span>
            {swatch(5)}MA5 {lots(data.vol5[a])}
          </span>
        </>
      )}
      {study === 'MARKET' && (
        <>
          <b>{lots(data.marketVolume[a])}</b>
          <span>
            {swatch(10)}MA5 {lots(data.market5[a])}
          </span>
          {!compact && (
            <>
              <span>上证量 {lots(data.market[a].shVol)}</span>
              <span>深成量 {lots(data.market[a].szVol)}</span>
            </>
          )}
        </>
      )}
      {study === 'MACD' && (
        <>
          <span>
            {swatch(5)}DIF {fixed(data.dif[a])}
          </span>
          <span>
            {swatch(10)}DEA {fixed(data.dea[a])}
          </span>
          <span>
            柱 <b className={changeClass(data.macd[a])}>{precision(data.macd[a])}</b>
          </span>
        </>
      )}
      {study === 'RSI' && (
        <>
          <span>
            {swatch(20)}
            <b>{fixed(data.rsi[a])}</b>
          </span>
          <span className="muted">参考线 30 / 70</span>
        </>
      )}
    </div>
  )
}

const upColor = (positive: boolean) => (positive ? 'var(--red)' : 'var(--green)')
type Scale = { x: (i: number) => number; bw: number; right: number; w: number }
function barRect(value: number, base: number, i: number, color: string, { x, bw }: Scale) {
  return (
    <rect
      key={i}
      x={x(i) - bw / 2}
      width={bw}
      y={Math.min(base, value)}
      height={Math.max(0.8, Math.abs(base - value))}
      fill={color}
    />
  )
}

function Subplot({
  panel,
  data,
  scale,
  cursor,
}: {
  panel: Box
  data: Quotes
  scale: Scale
  cursor: number | null
}) {
  const { x, right, w } = scale
  const { study, top, base } = panel
  const height = base - top
  const { marketVolume, market5, volume, vol5, macd, dif, dea, rsi, bars, sessions } = data
  const dot = (series: (number | null)[], y: (v: number) => number, color: string) => {
    if (cursor === null || series[cursor] === null) return null
    return (
      <circle
        cx={x(cursor)}
        cy={y(series[cursor]!)}
        r={3.1}
        fill={color}
        stroke="var(--surface)"
        strokeWidth={1.3}
      />
    )
  }
  if (study === 'VOL' || study === 'MARKET') {
    const market = study === 'MARKET'
    const values = market ? marketVolume : volume
    const avg = market ? market5 : vol5
    const peak = Math.max(...values, ...avg.map((v) => v ?? 0))
    const y = (v: number) => base - (v / peak) * height
    const color = market ? colors[10] : colors[5]
    return (
      <>
        {values.map((v, i) =>
          barRect(
            y(v),
            base,
            i,
            upColor(market ? sessions[i].shChange >= 0 : bars[i][4] >= bars[i][1]),
            scale,
          ),
        )}
        <polyline points={line(avg, x, y)} fill="none" stroke={color} strokeWidth={1.4} />
        {dot(avg, y, color)}
      </>
    )
  }
  if (study === 'MACD') {
    const floor = Math.min(0, ...macd, ...dif, ...dea)
    const span = Math.max(0.0001, Math.max(0, ...macd, ...dif, ...dea) - floor)
    const y = (v: number) => base - ((v - floor) / span) * height
    return (
      <>
        <path d={`M0 ${y(0)}H${right}`} stroke="var(--line-strong)" />
        <text x={w - 5} y={y(0) + 4} textAnchor="end">
          0
        </text>
        {macd.map((v, i) => barRect(y(v), y(0), i, upColor(v >= 0), scale))}
        <polyline points={line(dif, x, y)} fill="none" stroke={colors[5]} strokeWidth="1.5" />
        <polyline points={line(dea, x, y)} fill="none" stroke={colors[10]} strokeWidth="1.5" />
        {dot(dif, y, colors[5])}
        {dot(dea, y, colors[10])}
      </>
    )
  }
  const points = rsi.filter((n) => n !== null)
  const low = Math.max(0, Math.min(25, Math.min(...points) - 5))
  const high = Math.min(100, Math.max(75, Math.max(...points) + 5))
  const y = (v: number) => base - ((v - low) / (high - low)) * height
  return (
    <>
      {[30, 70].map((n) => (
        <g key={n}>
          <path className="grid" d={`M0 ${y(n)}H${right}`} />
          <text x={w - 5} y={y(n) + 3} textAnchor="end">
            {n}
          </text>
        </g>
      ))}
      <polyline points={line(rsi, x, y)} fill="none" stroke={colors[20]} strokeWidth="1.65" />
      {dot(rsi, y, colors[20])}
    </>
  )
}

type Marker = { i: number }
function Plot({
  tape,
  reveal,
  walk,
  identified,
  prefs,
  pin,
  lock,
  hover,
  track,
  tools,
  learn,
  data,
}: Pick<ChartProps, 'tape' | 'reveal' | 'walk' | 'prefs'> & {
  identified: boolean
  pin: number | null
  lock: (n: number | null) => void
  hover: Marker | null
  track: (p: Marker | null) => void
  tools: DrawingTools
  learn: Learn
  data: Quotes
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [{ width: w, height: h }, size] = useState({ width: 740, height: 500 })
  const { bars, prices, market } = data
  const end = bars.length - 1
  const cursor = pin ?? hover?.i ?? null
  const a = cursor ?? end
  const origin = walk ? '起始日' : '判断日'
  const trades = walk?.marks.filter(({ day }) => day > 0 && day <= reveal)
  const activeTrade = trades?.find(({ day }) => day === a - N + 1)
  const step = (change: number) => {
    lock(Math.min(end, Math.max(0, a + change)))
    track(null)
  }
  const release = () => {
    lock(null)
    track(null)
  }
  useLayoutEffect(() => {
    // A new date range can replace the entire plot on a narrow screen.
    // Measure before first paint instead of briefly drawing the desktop width.
    size(ref.current!.getBoundingClientRect())
    const observer = new ResizeObserver(([entry]) => size(entry.contentRect))
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.altKey || e.isComposing || document.querySelector('.pop')) return
      const dialog = (e.target as HTMLElement).closest('dialog[open]') ?? document.querySelector('dialog[open]')
      if (dialog && !dialog.contains(ref.current)) return
      if ((e.target as HTMLElement).matches('input,textarea,select,[contenteditable=true]')) return
      if (e.ctrlKey || e.metaKey) {
        if (tools.open && e.key.toLowerCase() === 'z') {
          e.preventDefault()
          if (e.shiftKey) tools.redo()
          else tools.undo()
        }
        return
      }
      if (tools.open && tools.selected !== undefined && ['Backspace', 'Delete'].includes(e.key)) {
        e.preventDefault()
        tools.remove()
        return
      }
      if (e.key === 'Escape' && (tools.open || pin !== null || document.querySelector('.chart-guide'))) {
        e.preventDefault()
        if (tools.tool || tools.selected !== undefined) tools.reset()
        else if (pin !== null) release()
        else if (tools.open) tools.close()
        else learn()
        return
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        step(e.key === 'ArrowLeft' ? -1 : 1)
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  })
  const ma = data.ma.filter((m) => prefs.averages.includes(m.n))
  const benchmark = prefs.benchmark
  const reference = benchmark ? market.map((b) => (b[benchmark] / market[0][benchmark]) * 100) : []
  const compact = w < 540
  const right = w - (compact ? 43 : 57)
  const pad = 3
  // Reserve the full walk from day zero so advancing doesn't shift previous candles.
  const slots = walk ? N + walk.total + 0.6 : bars.length + (reveal ? 0.6 : compact ? 4.5 : 5)
  const dx = (right - pad) / slots
  const x = (i: number) => pad + dx * (i + 0.55)
  const scale = { x, bw: Math.max(1.5, dx * 0.69), right, w }
  const axis = h - 23,
    first = 12
  const studies = allStudies.filter((s) => prefs.studies.includes(s))
  const panelH = Math.min(axis * 0.22, (axis + 20) / (studies.length + 3.65))
  const boundary = axis - studies.length * panelH
  const panels: Box[] = studies.map((study, i) => {
    const start = boundary + i * panelH
    return { study, start, top: start + (compact ? 18 : 21), base: start + panelH - 4 }
  })
  const cutoff = x(N - 0.5) + dx * 0.13
  const through = walk && reveal < walk.total ? cutoff + dx * reveal : right
  const min = Math.min(...bars.map((b) => b[3])),
    max = Math.max(...bars.map((b) => b[2]))
  const values = ma.flatMap((m) => m.values.filter((v) => v !== null))
  const low = Math.min(min, ...values, ...reference),
    high = Math.max(max, ...values, ...reference)
  const gap = (high - low || 1) * 0.068
  const bottom = low - gap,
    top = high + gap
  const y = (p: number) => first + ((top - p) / (top - bottom)) * (boundary - first - 9)
  const lastColor = upColor(data.sessions[end].percent >= 0)
  const tagColor = cursor === null ? lastColor : 'var(--ink)'
  const axisPoints = [
    ...(compact ? [0, 19, 39, 59] : [0, 9, 19, 29, 39, 49, 59]),
    ...(reveal >= 5 && !compact ? [end] : []),
  ]
  const at = (cx: number): Marker | null => {
    const box = ref.current!.getBoundingClientRect()
    const i = Math.round((cx - box.left - pad) / dx - 0.55)
    return i >= 0 && i <= end ? { i } : null
  }
  const cx = x(a)
  const priceY = y(prices[a])
  const date = identified ? tape.bars[a][0] : rel(a)
  const labelW = identified ? 83 : 46
  const labelX = Math.max(0, Math.min(cx - labelW / 2, w - labelW))
  const extrema = [max, min].map((value, j) => {
    const px = x(bars.findIndex((b) => b[j === 0 ? 2 : 3] === value))
    return { value, px, py: y(value) + (j ? 1 : -1), side: px > right * 0.65 ? -1 : 1 }
  })
  // Plan prices never participate in the axis bounds. Look for open space on the
  // left of the plot, keeping labels off candles, averages, extrema and the right scale.
  const levels = (['stop', 'take'] as const).flatMap((kind) => {
    const value = walk?.levels?.[kind]
    if (value === undefined || !Number.isFinite(value) || value < bottom || value > top) return []
    const label = (kind === 'stop' ? '止损 ' : '止盈 ') + fixed(value)
    return [{ kind, label, py: y(value) }]
  })
  const labelSlot = (py: number) => {
    if (w < 430 || py < first + 8 || py > boundary - 10) return
    if (levels.length === 2 && Math.abs(levels[0].py - levels[1].py) < 17) return
    return [5, 90, 175].find((left) => {
      if (extrema.some((e) => Math.abs(py - e.py) < 16 && Math.abs(left + 40 - (e.px + 36 * e.side)) < 80)) return false
      return bars.every((b, i) => {
        if (x(i) < left - dx || x(i) > left + 80 + dx) return true
        if (y(b[2]) - 10 < py && y(b[3]) + 10 > py) return false
        const near = (v: number | null) => v != null && Math.abs(y(v) - py) < 8
        return !near(reference[i]) && !ma.some((m) => near(m.values[i]))
      })
    })
  }
  return (
    <>
      {(identified || walk) && (
        <div className={identified ? 'date-line' : 'walk-reference'}>
          {identified && (
            <>
              <span>{tape.bars[0][0]} 至 {tape.bars[end][0]}</span>
              <span>{origin} {tape.bars[N - 1][0]}</span>
              {tape.legacySymbol && <span>原代码 {tape.legacySymbol}</span>}
            </>
          )}
          {activeTrade && (!identified || cursor !== null) ? (
            <b className={'walk-trade ' + activeTrade.action}>{tradeLabel(activeTrade, bars[a][1])}</b>
          ) : !identified && (
            <>
              <b className="walk-trade buy">模拟买入</b>
              <b className="walk-trade sell">模拟卖出</b>
            </>
          )}
          <button
            className="jump-day"
            disabled={!!walk && reveal === 0}
            onClick={() => {
              if (pin === N - 1) release()
              else {
                track(null)
                lock(N - 1)
              }
            }}
          >
            {pin === N - 1 && reveal ? '查看第 ' + reveal + ' 日' : '定位' + origin}
          </button>
        </div>
      )}
      <QuoteStrip data={data} a={a} learn={learn} />
      {tools.open && <DrawingBar tools={tools} help={learn} begin={(t) => { release(); tools.begin(t) }} />}
      <div className="plot-head row between">
        <div className="legend">
          {ma.length
            ? ma.map(({ n, values }) => (
                <button key={n} className="study-link" aria-label={'MA' + n + ' 说明'}
                  title="均线说明" onClick={() => learn('MA', n)}>
                  <span><i style={{ background: colors[n] }} />MA{n} <b>{fixed(values[a])}</b></span>
                </button>
              ))
            : '均线已隐藏'}
          {benchmark && (
            <button className="study-link benchmark" title="大盘对照说明" onClick={() => learn('benchmark')}>
              <span><i />{benchmark === 'sh' ? '上证' : '深成'} <b>{fixed(reference[a])}</b></span>
            </button>
          )}
        </div>
        {pin !== null ? (
          <div className="cursor-controls">
            <Pin size={12} />
            <button disabled={a === 0} aria-label="前一日" onClick={() => step(-1)}>
              <ChevronLeft size={15} />
            </button>
            <button disabled={a === end} aria-label="后一日" onClick={() => step(1)}>
              <ChevronRight size={15} />
            </button>
            <button onClick={release}>回到最新</button>
          </div>
        ) : (
          <span className="muted normalized">{hover ? '点击锁定 · ← → 逐日查看' : '首日收盘 = 100'}</span>
        )}
      </div>
      <div
        className={'plot' + (tools.tool || tools.selected !== undefined ? ' drawing' : '')}
        ref={ref}
        tabIndex={0}
        aria-label="行情图，按左右方向键查看相邻交易日，按 Esc 回到最新"
        onPointerMove={(e) => {
          if (tools.tool || (tools.open && e.buttons)) return
          const p = at(e.clientX)
          if (e.pointerType === 'touch') {
            if (p) lock(p.i)
          } else if (pin === null && hover?.i !== p?.i) track(p)
        }}
        onPointerLeave={() => track(null)}
        onPointerCancel={() => track(null)}
        onPointerDown={(e) => {
          if (e.button !== 0 || tools.tool) return
          tools.select(undefined)
          const p = at(e.clientX)
          if (p && p.i !== pin) {
            lock(p.i)
            track(null)
          } else release()
        }}
      >
        <svg
          width={w}
          height={h}
          role="img"
          aria-label={
            '日 K 线、' +
            studies.map((s) => studyNames[s]).join('、') +
            '，已展示 ' +
            bars.length +
            ' 个交易日'
          }
        >
          {[0, 1, 2, 3, 4].map((n) => {
            const price = top - ((top - bottom) * n) / 4
            return (
              <g key={n}>
                <path className="grid" d={`M0 ${y(price)}H${right}`} />
                {Math.abs(y(price) - priceY) > 17 && (
                  <text x={w - 2} y={y(price) + 4} textAnchor="end">
                    {fixed(price)}
                  </text>
                )}
              </g>
            )
          })}
          {axisPoints.map((i) => (
            <g key={i}>
              <path className="grid light" d={`M${x(i)} ${first}V${axis}`} />
              {(cursor === null || x(i) < labelX - 24 || x(i) > labelX + labelW + 24) && (
                <text x={i === 0 ? 0 : x(i)} y={h - 6} textAnchor={i === 0 ? 'start' : 'middle'}>
                  {rel(i)}
                </text>
              )}
            </g>
          ))}
          <rect
            x={cutoff}
            y={first}
            width={Math.max(0, through - cutoff)}
            height={axis - first}
            fill={reveal ? 'var(--future)' : 'var(--zone)'}
          />
          {through < right && (
            <rect x={through} y={first} width={right - through} height={axis - first} fill="var(--zone)" />
          )}
          <path
            d={`M${cutoff} ${first}V${axis}`}
            stroke={reveal ? '#e7ad19' : 'var(--line-strong)'}
            strokeDasharray="4 4"
            strokeWidth={reveal ? 1.5 : 1}
          />
          {!reveal ? (
            <g transform={`translate(${(cutoff + right) / 2} ${boundary / 2})`}>
              <circle r={Math.min(14, (right - cutoff) * 0.4)} fill="var(--surface)" stroke="var(--line)" />
              <text className="question" y={4.5} textAnchor="middle">
                ?
              </text>
            </g>
          ) : (
            <text x={cutoff - 5} y={first - 3} textAnchor="end" style={{ fill: 'var(--ochre)' }}>
              {origin}
            </text>
          )}
          {levels.map(({ kind, py, label }) => (
            <path key={kind} data-level={kind} d={`M0 ${py}H${right}`} aria-label={label}>
              <title>{label}</title>
            </path>
          ))}
          {bars.map(([_, o, hi, lo, c], i) => (
            <g key={i} className={data.sessions[i].limitUp ? 'candle limit-up' : 'candle'}>
              <path
                d={`M${x(i)} ${y(hi)}V${y(lo)}`}
                stroke={upColor(c >= o)}
                strokeWidth={Math.min(1.25, scale.bw / 2)}
              />
              {barRect(y(o), y(c), i, upColor(c >= o), scale)}
            </g>
          ))}
          {benchmark && (
            <polyline
              points={line(reference, x, y)}
              fill="none"
              stroke="var(--subtle)"
              strokeWidth="1.5"
              strokeDasharray="6 3"
            />
          )}
          {ma.map((m) => (
            <polyline
              key={m.n}
              fill="none"
              points={line(m.values, x, y)}
              strokeWidth={compact ? 1.2 : 1.65}
              stroke={colors[m.n]}
            />
          ))}
          {extrema.map(({ value, px, py, side }, j) => (
            <g key={j} className="extremum" transform={`translate(${px} ${py})`}>
              <path d={`M0 0h${side * 13}`} stroke="var(--subtle)" />
              <text x={side * 16} y="4" textAnchor={side === 1 ? 'start' : 'end'}>
                {fixed(value)}
              </text>
            </g>
          ))}
          <g transform={`translate(0 ${y(prices[end])})`}>
            <path d={`M0 0H${right + 2}`} stroke={lastColor} strokeDasharray="4 4" opacity=".65" />
          </g>
          {levels.map(({ kind, py, label }) => {
            const left = labelSlot(py)
            return left !== undefined && <text key={kind} data-level={kind} x={left} y={py + 4}>{label}</text>
          })}
          <g transform={`translate(0 ${priceY})`}>
            <rect x={right + 1} width={w - right - 1} y="-10.5" height="21" rx="4" fill={tagColor} />
            <text
              className="last-price"
              x={(w + right) / 2}
              textAnchor="middle"
              y="4"
              style={cursor === null ? undefined : { fill: 'var(--surface)' }}
            >
              {fixed(prices[a])}
            </text>
          </g>
          {panels.map((panel) => (
            <g key={panel.study}>
              <path stroke="var(--line)" d={`M0 ${panel.start}H${right}`} />
              <Subplot data={data} panel={panel} scale={scale} cursor={cursor} />
            </g>
          ))}
          <path stroke="var(--line)" d={`M0 ${axis}H${right}`} />
          {trades?.map((trade) => {
            const i = N - 1 + trade.day
            const open = bars[i][1]
            const label = tradeLabel(trade, open)
            const half = Math.min(6, dx * 0.46)
            const height = trade.action === 'buy' ? 9 : -9
            return (
              <path
                key={trade.day}
                data-trade={trade.action}
                data-day={trade.day}
                aria-label={label}
                transform={`translate(${x(i)} ${y(open)})`}
                d={`M0 0L${-half} ${height}H${half}Z`}
                stroke="var(--surface)"
                strokeWidth={compact ? 0.8 : 1.2}
                strokeLinejoin="round"
                fill={upColor(trade.action === 'buy')}
              >
                <title>{label}</title>
              </path>
            )
          })}
          {data.sessions.map((session, i) => session.limitUp && (
            <g key={i} className="limit-mark" transform={'translate(' + x(i) + ' ' + (y(bars[i][2]) - 8) + ')'}
              aria-label={rel(i) + ' 涨停（估算）'}>
              <title>{rel(i)} 涨停（估算） · {rate(session.percent)}</title>
              <path d="M0 -4.8 4.4 0 0 4.8 -4.4 0Z" strokeWidth={1.25} />
            </g>
          ))}
          {cursor !== null && (
            <>
              <path className="hair" d={`M${cx} ${first}V${axis}M0 ${priceY}H${right}`} />
              <circle cx={cx} cy={priceY} r="3.8" fill="var(--ink)" stroke="var(--surface)" />
              <rect x={labelX} y={axis + 3} width={labelW} height={20} rx={4} fill="var(--ink)" />
              <text x={labelX + labelW / 2} y={h - 6} textAnchor="middle" style={{ fill: 'var(--surface)' }}>
                {date}
              </text>
            </>
          )}
          {(tools.open || tools.items.length > 0) && (
            <DrawingLayer key={tools.tool ?? 'edit'} tools={tools} bars={bars}
              scale={{ x, y, dx, right, first, base: boundary - 9, top, bottom }} />
          )}
        </svg>
        {panels.map((panel) => (
          <PanelLabel key={panel.study} panel={panel} compact={compact} data={data} a={a} learn={learn} />
        ))}
      </div>
    </>
  )
}
