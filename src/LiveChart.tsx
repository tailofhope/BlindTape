import { useId, useLayoutEffect, useRef, useState } from 'react'
import { closingTick, minuteTime } from './intraday.ts'
import './liveChart.css'

type Props = {
  prices: number[]
  volumes: number[]
  previous: number
  trades: { tick: number; action: 'buy' | 'sell'; lots?: number; yuan?: number }[]
  interval?: 1 | 5
  animateMs?: number
}

const lots = (volume: number) => volume.toLocaleString('zh-CN') + ' 手'
const signed = (v: number) => (v > 0 ? '+' : '') + v.toFixed(2) + '%'
const levels = [1, .5, 0, -.5, -1]
const axisLabel = (k: number, range: number) =>
  k ? (k > 0 ? '+' : '') + Number((k * range).toFixed(2)) + '%' : '昨收 0%'

export function LiveChart({ prices, volumes, previous, trades, interval = 5, animateMs = 0 }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const gradient = useId()
  const [{ width, height }, resize] = useState({ width: 330, height: 245 })
  useLayoutEffect(() => {
    const node = ref.current!
    resize(node.getBoundingClientRect())
    const observer = new ResizeObserver(([entry]) => resize(entry.contentRect))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  // The x axis always covers a full session. Neither scale uses unrevealed bars.
  const end = closingTick(interval)
  const time = (tick: number) => minuteTime(tick, interval)
  const grid = [0, end / 4, end / 2, end * .75, end]
  const ticks = width >= 440 ? grid : [0, end / 2, end]
  const moves = prices.map(p => (p / previous - 1) * 100)
  const last = moves.length - 1
  const peak = Math.max(...moves.map(Math.abs))
  const step = peak < 1 ? .1 : peak < 5 ? .5 : peak < 12 ? 1 : 2
  const range = Math.max(.5, Math.ceil(peak * 1.08 / step) * step)
  const volumePeak = Math.max(...volumes, 1)
  const left = width < 300 ? 49 : 54
  const right = width - 8
  const top = 10
  const base = height - 21
  const volumeTop = base - Math.round(height * .21)
  const bottom = volumeTop - 25
  const dx = (right - left) / end
  // A minute may be less than one CSS pixel wide. Preserve individual bars
  // and their colors, narrowing the gaps before narrowing the bars.
  const barWidth = Math.max(dx * .68, Math.min(1, dx * .95))
  const x = (i: number) => left + dx * i
  const y = (change: number) => top + (bottom - top) * (1 - change / range) / 2
  const ys = moves.map(y)
  const heights = volumes.map(v => v > 0 ? Math.max(1, v / volumePeak * (base - volumeTop)) : 0)
  const points = ys.map((py, i) => x(i) + ',' + py).join(' ')

  // Each letter occupies a distinct cell, even with fills at consecutive ticks.
  // Keep the dot at the true price and prefer open space close to that tick.
  const fills = trades.filter(t => t.tick >= 0 && t.tick <= last)
  const area = Math.max(1, right - left)
  const span = Math.max(1, bottom - top + 12)
  const letterWidth = 20
  // At one-minute resolution, hundreds of letters can obscure the entire
  // price line. In a crowded view, only repeat each letter once per column.
  // Every fill keeps its own pin, title and accessible execution details.
  const crowded = interval === 1 && fills.length * letterWidth > area
  const column = (tick: number, action: string) => action + Math.floor(tick * dx / letterWidth)
  const latest = new Map<string, number>()
  if (crowded) for (const { tick, action } of fills) latest.set(column(tick, action), tick)
  const labels = crowded ? latest.size : fills.length
  let pitch = letterWidth
  while (pitch > 10 && Math.floor(area / pitch) * Math.floor(span / pitch) < labels * 2) pitch -= 2
  const cols = Math.max(1, Math.floor(area / pitch))
  const rows = Math.max(1, Math.floor(span / pitch))
  const radius = (pitch - 2) / 2
  const seats = Array.from({ length: fills.length ? cols * rows : 0 }, (_, n) => {
    const cx = (left + right) / 2 + (n % cols - (cols - 1) / 2) * pitch
    const cy = (top + bottom) / 2 + (Math.floor(n / cols) - (rows - 1) / 2) * pitch
    const point = ys.some((v, i) => Math.abs(x(i) - cx) < radius + 4 && Math.abs(v - cy) < radius + 4)
    const cross = ys.some((v, i) => i && x(i) >= cx - radius && x(i - 1) <= cx + radius &&
      Math.min(ys[i - 1], v) < cy + radius && Math.max(ys[i - 1], v) > cy - radius)
    return { cx, cy, penalty: point ? 1000 : cross ? 50 : 0 }
  })
  const place = (px: number, py: number, buy: boolean) => {
    const score = ({ cx, cy, penalty }: typeof seats[number]) =>
      Math.abs(px - cx) * 2.5 + Math.abs(py - cy) + (buy === (cy > py) ? 0 : 15) + penalty
    let best = 0
    for (let i = 1; i < seats.length; i++) if (score(seats[i]) < score(seats[best])) best = i
    return seats.splice(best, 1)[0]
  }
  const marks = fills.map(({ tick, action, lots: quantity, yuan }) => {
    const px = x(tick)
    const py = ys[tick]
    const buy = action === 'buy'
    const seat = !crowded || latest.get(column(tick, action)) === tick ? place(px, py, buy) : undefined
    const title = time(tick) + (buy ? ' 买入' : ' 卖出') + (quantity == null ? '' : ' ' + lots(quantity)) +
      (yuan == null ? '' : ' · ' + yuan.toFixed(2) + ' 元/股') + '，较昨收 ' + signed(moves[tick])
    return { px, py, seat, tick, action, quantity, title, label: buy ? 'B' : 'S', color: buy ? '#d63844' : '#00846a' }
  })

  // The quote and trade price always use the revealed print. Only SVG geometry
  // moves between two committed snapshots, never the React tree or market clock.
  const tradeKey = marks.map(m => [m.tick, m.action, m.quantity].join(':')).join(',')
  const frame = { prices, volumes, previous, interval, width, height, range, ys, volumePeak, heights, tradeKey }
  const prior = useRef<typeof frame | null>(null)
  const moving = useRef(false)
  useLayoutEffect(() => {
    const before = prior.current
    prior.current = frame
    const svg = ref.current?.querySelector('svg')
    if (!svg) return
    const sameSession = before && before.interval === interval && before.previous === previous && before.width === width &&
      before.height === height && before.tradeKey === tradeKey
    const appended = sameSession && last > 0 && before.prices.length === last &&
      before.volumes.length + 1 === volumes.length &&
      before.prices.every((v, i) => prices[i] === v) && before.volumes.every((v, i) => volumes[i] === v)
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const tween = appended && animateMs > 0 && Number.isFinite(animateMs) && !motion.matches && !document.hidden
    // React may have retained identical props after a pause or order. Restore
    // any attributes changed by a frame even if no new print was appended.
    const interrupted = moving.current
    if (!before || (!tween && !interrupted)) return
    const line = svg.querySelector('.live-line')!
    const fill = svg.querySelector('.live-fill')
    const cursor = svg.querySelector('.live-cursor')
    const head = svg.querySelectorAll('.live-glow, .live-latest')
    const bars = svg.querySelectorAll('.live-volume-bar')
    const pins = svg.querySelectorAll('[data-live-trade] circle')
    const stems = svg.querySelectorAll('.live-stem')
    const axis = svg.querySelectorAll('.live-axis')
    const zoom = before.range !== range
    const prefix = points.slice(0, points.lastIndexOf(' ') + 1)

    const draw = (p: number) => {
      const done = p === 1
      const mix = (from: number, to: number) => from + (to - from) * p
      const px = done ? x(last) : x(last - 1 + p)
      const py = done ? ys[last] : mix(before.ys[last - 1], ys[last])
      const trail = zoom && !done
        ? before.ys.map((v, i) => x(i) + ',' + mix(v, ys[i])).join(' ') + ' ' : prefix
      const path = done ? points : trail + px + ',' + py
      line.setAttribute('points', path)
      fill?.setAttribute('points', left + ',' + bottom + ' ' + path + ' ' + px + ',' + bottom)
      cursor?.setAttribute('x1', String(px))
      cursor?.setAttribute('x2', String(px))
      cursor?.setAttribute('y1', String(py))
      head.forEach(dot => {
        dot.setAttribute('cx', String(px))
        dot.setAttribute('cy', String(py))
      })
      // On a delayed frame, the next print can land before the last draw.
      // Settle the previous projection before starting the new segment.
      const settle = done || (interrupted && p === 0)
      if (zoom || settle) {
        // A linear blend of projected y positions is linear in 1 / range.
        const span = done ? range : 1 / mix(1 / before.range, 1 / range)
        axis.forEach((text, i) => {
          const value = axisLabel(levels[i], span)
          if (text.textContent !== value) text.textContent = value
        })
        let stem = 0
        pins.forEach((pin, i) => {
          const { tick, py, seat } = marks[i]
          const anchor = String(done ? py : mix(before.ys[tick], py))
          pin.setAttribute('cy', anchor)
          if (seat) stems[stem++].setAttribute('y1', anchor)
        })
      }
      const drawBar = (bar: Element, i: number) => {
        const h = done ? heights[i] : mix(before.heights[i] ?? 0, heights[i])
        bar.setAttribute('height', String(h))
        bar.setAttribute('y', String(base - h))
      }
      // A new minute normally changes only its own volume column.
      if (before.volumePeak !== volumePeak || (interrupted && settle)) bars.forEach(drawBar)
      else if (last) drawBar(bars[last - 1], last - 1)
    }

    moving.current = !!tween
    if (!tween) return draw(1)
    const start = performance.now()
    let id: number
    const stop = () => {
      cancelAnimationFrame(id)
      motion.removeEventListener('change', finish)
      document.removeEventListener('visibilitychange', finish)
    }
    const finish = () => {
      stop()
      moving.current = false
      draw(1)
    }
    const stepFrame = (now: number) => {
      const p = Math.max(0, (now - start) / animateMs)
      if (p >= 1) return finish()
      draw(p)
      id = requestAnimationFrame(stepFrame)
    }
    draw(0)
    id = requestAnimationFrame(stepFrame)
    motion.addEventListener('change', finish)
    document.addEventListener('visibilitychange', finish)
    return stop
  }, [prices.join(','), volumes.join(','), previous, interval, width, height, tradeKey, animateMs])

  return (
    <div className="live-chart" data-interval={interval} ref={ref}>
      {last >= 0 && width > left + 8 && height > 100 && (
        <svg viewBox={'0 0 ' + width + ' ' + height} role="img"
          aria-label={time(last) + ' 分时走势，较昨收 ' + signed(moves[last]) + (last ? '，' + interval + ' 分钟量 ' + lots(volumes[last - 1]) : '')}>
          <defs>
            <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" y1={top} x2="0" y2={bottom}>
              <stop stopColor="var(--ma10)" stopOpacity=".16" />
              <stop offset="1" stopColor="var(--ma10)" stopOpacity=".015" />
            </linearGradient>
          </defs>
          <g className="live-grid">
            {grid.map(tick => (
              <path key={tick} d={'M' + x(tick) + ' ' + top + 'V' + bottom + 'M' + x(tick) + ' ' + volumeTop + 'V' + base}
                strokeDasharray={tick % (end / 2) ? '3 4' : undefined} />
            ))}
            <path d={'M' + left + ' ' + base + 'H' + right} />
          </g>
          {levels.map(k => (
            <g key={k} transform={'translate(0 ' + y(k * range) + ')'}>
              <line x1={left} x2={right} stroke={k ? 'var(--line)' : 'var(--subtle)'}
                strokeDasharray={k === 0 ? '4 3' : Math.abs(k) === .5 ? '2 4' : undefined} />
              <text className="live-axis" x={left - 8} dy=".34em" textAnchor="end" fill={k > 0 ? 'var(--red)' : k < 0 ? 'var(--green)' : 'var(--secondary)'}>
                {axisLabel(k, range)}
              </text>
            </g>
          ))}
          {last > 0 && <>
            <polygon className="live-fill" fill={'url(#' + gradient + ')'} points={left + ',' + bottom + ' ' + points + ' ' + x(last) + ',' + bottom} />
            <line className="live-cursor" x1={x(last)} x2={x(last)} y1={y(moves[last])} y2={bottom}
              stroke="var(--ma10)" strokeOpacity=".55" strokeDasharray="2 3" />
          </>}
          {last === 0 && <text x={(left + right) / 2} y={y(0) - 10} textAnchor="middle">播放后逐步显示分时和成交量</text>}
          <polyline className="live-line" points={points} />
          {marks.map(({ tick, color, px, py, seat }) => seat && (
            <line key={tick} className="live-stem" x1={px} y1={py} x2={seat.cx} y2={seat.cy} stroke={color} />
          ))}
          {marks.map(({ tick, action, label, color, px, py, seat, title }) => (
            <g key={tick} data-live-trade={action} data-tick={tick} data-code={label} fill={color} role="img" aria-label={title}>
              <title>{title}</title>
              {seat && <>
                <rect x={seat.cx - radius} y={seat.cy - radius} width={2 * radius} height={2 * radius} rx="4"
                  stroke="var(--surface)" strokeWidth="1" />
                <text x={seat.cx} y={seat.cy} dy=".35em" textAnchor="middle" fill="white" fontWeight="750"
                  fontSize={Math.min(12, radius + 4)}>{label}</text>
              </>}
              <circle cx={px} cy={py} r={tick === last ? 6 : seat ? Math.max(2.5, Math.min(3.5, dx * .48)) : 1.6}
                stroke="var(--surface)" strokeWidth={seat ? 1 : .5} />
            </g>
          ))}
          <circle className="live-glow" cx={x(last)} cy={y(moves[last])} r="7" fill="var(--gold)" opacity=".21" />
          <circle className="live-latest" cx={x(last)} cy={y(moves[last])} r="4" fill="var(--gold)" stroke="var(--surface)" strokeWidth="1.4" />
          <text x="0" y={bottom + 16}>{interval} 分钟量 <tspan fill="var(--secondary)" fontWeight="580">{last ? lots(volumes[last - 1]) : '—'}</tspan></text>
          {volumes.map((v, i) => {
            const h = heights[i]
            const delta = prices[i + 1] - prices[i]
            return (
              <rect className="live-volume-bar" key={i} x={x(i + 1) - barWidth / 2} width={barWidth} y={base - h} height={h}
                fill={delta > 0 ? 'var(--red)' : delta < 0 ? 'var(--green)' : 'var(--muted)'} opacity={i + 1 === last ? 1 : .78}>
                <title>{time(i + 1) + ' ' + lots(v)}</title>
              </rect>
            )
          })}
          {ticks.map(tick => (
            <text key={tick} x={x(tick)} y={height - 4} textAnchor={tick === 0 ? 'start' : tick === end ? 'end' : 'middle'}>{time(tick)}</text>
          ))}
        </svg>
      )}
    </div>
  )
}
