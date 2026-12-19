import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Maximize2,
  Pin,
  RefreshCw,
  SlidersHorizontal,
  Star,
} from 'lucide-react'
import { N, allStudies, boardNames, changeClass, signed, studyNames } from './engine.ts'
import { quotes, type Quotes } from './quotes.ts'
import type { Preferences, Study, Tape } from './types'
import { Menu, Modal } from './ui.tsx'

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

type ChartProps = {
  tape: Tape
  reveal: number
  prefs: Preferences
  setPrefs: (v: Partial<Preferences>) => void
  starred: boolean
  star: () => void
  skip?: () => void
}

function ChartOptions({ prefs, setPrefs }: Pick<ChartProps, 'prefs' | 'setPrefs'>) {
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
      {() => (
        <>
          <strong>主图均线</strong>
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

export function Chart({ tape, reveal, prefs, setPrefs, starred, star, skip }: ChartProps) {
  const [expanded, expand] = useState(false)
  const [pin, lock] = useState<number | null>(null)
  useLayoutEffect(() => lock(null), [tape, reveal])
  const name = reveal ? tape.name + ' ' + tape.symbol : '匿名行情'
  const kind = reveal ? boardNames[tape.board] : tape.kind === 'index' ? '指数' : '个股'
  const controls = (
    <div className="row chart-actions">
      <ChartOptions prefs={prefs} setPrefs={setPrefs} />
      <button
        className={'icon ' + (starred ? 'starred' : '')}
        title={starred ? '取消收藏' : '收藏本题'}
        aria-label={starred ? '取消收藏' : '收藏本题'}
        onClick={star}
      >
        <Star />
      </button>
      {skip && (
        <button className="plain small" onClick={skip}>
          <RefreshCw size={16} />
          换一题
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
      pin={pin !== null && pin < N + reveal ? pin : null}
      lock={lock}
      key={tape.id + reveal}
      tape={tape}
      reveal={reveal}
      prefs={prefs}
    />
  )
  return (
    <section className="card chart-card">
      <div className="row between chart-head">
        <div className="row chart-name">
          {!reveal && <EyeOff className="eye" size={19} />}
          <h2>{name}</h2>
          <span className="symbol-type">{kind} · 日 K</span>
          {!reveal && <span className="count muted">60 个交易日</span>}
        </div>
        {controls}
      </div>
      {plot}
      {expanded && (
        <Modal label={name + ' · 日 K'} wide onClose={() => expand(false)} className="expanded">
          {controls}
          {plot}
        </Modal>
      )}
    </section>
  )
}

type Readout = { data: Quotes; a: number }
function QuoteStrip({ data, a }: { data: Quotes; a: number }) {
  const { prev, delta, percent, amplitude, volumeRatio, shChange, szChange, fiveDay } = data.sessions[a]
  const [, open, high, low, close] = data.bars[a]
  const price = (v: number) => <b className={changeClass(v - prev)}>{fixed(v)}</b>
  return (
    <div className="quote-strip" aria-label={rel(a) + ' 行情快照'} data-session={a}>
      <div className={'quote-close ' + changeClass(delta)}>
        <div>
          <strong>{fixed(close)}</strong>
          <span>{data.bars.length === N && a === N - 1 ? '最新收盘' : rel(a) + ' 收盘'}</span>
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
function PanelLabel({ data, a, panel, compact }: { panel: Box; compact: boolean } & Readout) {
  const { study, start } = panel
  const swatch = (n: number) => <i style={{ background: colors[n] }} />
  return (
    <div className="sub-legend legend" style={{ top: start + 1 }} data-study={study}>
      {study === 'VOL' && (
        <>
          <strong>成交量</strong>
          <b>{lots(data.volume[a])}</b>
          <span>
            {swatch(5)}MA5 {lots(data.vol5[a])}
          </span>
        </>
      )}
      {study === 'MARKET' && (
        <>
          <strong title="沪深两条指数行情成交量之和，不含北交所">大盘成交量</strong>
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
          <strong>MACD{!compact && <small> (12, 26, 9)</small>}</strong>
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
          <strong>RSI (14)</strong>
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
  prefs,
  pin,
  lock,
}: Pick<ChartProps, 'tape' | 'reveal' | 'prefs'> & { pin: number | null; lock: (n: number | null) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [{ width: w, height: h }, size] = useState({ width: 740, height: 500 })
  const [hover, track] = useState<Marker | null>(null)
  const data = useMemo(() => quotes(tape, reveal), [tape, reveal])
  const { bars, prices, market } = data
  const end = bars.length - 1
  const cursor = pin ?? hover?.i ?? null
  const a = cursor ?? end
  const step = (change: number) => {
    lock(Math.min(end, Math.max(0, a + change)))
    track(null)
  }
  const release = () => {
    lock(null)
    track(null)
  }
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => size(entry.contentRect))
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing || document.querySelector('.pop')) return
      const dialog = document.querySelector('dialog[open]')
      if (dialog && !dialog.contains(ref.current)) return
      if ((e.target as HTMLElement).matches('input,textarea,select,[contenteditable=true]')) return
      if (e.key === 'Escape' && pin !== null) {
        e.preventDefault()
        release()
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
  const dx = (right - pad) / (bars.length + (reveal ? 0.6 : compact ? 4.5 : 5))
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
  const date = reveal ? tape.bars[a][0] : rel(a)
  const labelW = reveal ? 83 : 46
  const labelX = Math.max(0, Math.min(cx - labelW / 2, w - labelW))
  return (
    <>
      {reveal > 0 && (
        <div className="date-line">
          <span>
            {tape.bars[0][0]} 至 {tape.bars[end][0]}
          </span>
          <span>判断日 {tape.bars[N - 1][0]}</span>
          {tape.legacySymbol && <span>原代码 {tape.legacySymbol}</span>}
          <button
            className="jump-day"
            onClick={() => {
              if (pin === N - 1) release()
              else {
                track(null)
                lock(N - 1)
              }
            }}
          >
            {pin === N - 1 ? '查看第 ' + reveal + ' 日' : '定位判断日'}
          </button>
        </div>
      )}
      <QuoteStrip data={data} a={a} />
      <div className="plot-head row between">
        <div className="legend">
          {ma.length
            ? ma.map(({ n, values }) => (
                <span key={n}>
                  <i style={{ background: colors[n] }} />
                  MA{n} <b>{fixed(values[a])}</b>
                </span>
              ))
            : '均线已隐藏'}
          {benchmark && (
            <span className="benchmark">
              <i />
              {benchmark === 'sh' ? '上证' : '深成'} <b>{fixed(reference[a])}</b>
            </span>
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
        className="plot"
        ref={ref}
        tabIndex={0}
        aria-label="行情图，按左右方向键查看相邻交易日，按 Esc 回到最新"
        onPointerMove={(e) => {
          const p = at(e.clientX)
          if (e.pointerType === 'touch') {
            if (p) lock(p.i)
          } else if (pin === null && hover?.i !== p?.i) track(p)
        }}
        onPointerLeave={() => track(null)}
        onPointerCancel={() => track(null)}
        onPointerDown={(e) => {
          if (e.button !== 0) return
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
            width={Math.max(0, right - cutoff)}
            height={axis - first}
            fill={reveal ? 'var(--future)' : 'var(--zone)'}
          />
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
              判断日
            </text>
          )}
          {bars.map(([_, o, hi, lo, c], i) => (
            <g key={i} className="candle">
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
          {[max, min].map((v, j) => {
            const index = bars.findIndex((b) => b[j === 0 ? 2 : 3] === v)
            const s = x(index) > right * 0.65 ? -1 : 1
            return (
              <g key={j} className="extremum" transform={`translate(${x(index)} ${y(v) + (j ? 1 : -1)})`}>
                <path d={`M0 0h${s * 13}`} stroke="var(--subtle)" />
                <text x={s * 16} y="4" textAnchor={s === 1 ? 'start' : 'end'}>
                  {fixed(v)}
                </text>
              </g>
            )
          })}
          <g transform={`translate(0 ${y(prices[end])})`}>
            <path d={`M0 0H${right + 2}`} stroke={lastColor} strokeDasharray="4 4" opacity=".65" />
          </g>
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
        </svg>
        {panels.map((panel) => (
          <PanelLabel key={panel.study} panel={panel} compact={compact} data={data} a={a} />
        ))}
      </div>
    </>
  )
}
