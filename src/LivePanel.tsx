import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ArrowRight, FastForward, Minus, Pause, Play, Plus, SkipForward } from 'lucide-react'
import { N, changeClass, signed } from './engine.ts'
import { closingTick, minuteTime, type Fill, type Playback } from './intraday.ts'
import { money } from './lots.ts'
import { formatLots } from './quotes.ts'
import type { liveReading, WalkDraft } from './walk.ts'
import type { Tape } from './types'
import { LiveChart } from './LiveChart.tsx'
import { OpeningContext } from './MarketStrip.tsx'
import './live.css'

type Props = {
  draft: WalkDraft
  tape: Tape
  data: ReturnType<typeof liveReading>
  updateLive: (next: Playback) => void
  advance: () => void
}

function Percent({ n }: { n?: number }) {
  return n === undefined ? <b>—</b> : <b className={changeClass(n)}>{signed(n)}</b>
}

function Balance({ data, justSold }: Pick<Props, 'data'> & { justSold: boolean }) {
  const { account, change, holding, lastProfit, realized, floating } = data
  const showSale = realized != null && (justSold || !holding)
  const detail = showSale ? lastProfit : account?.unrealized
  return <div className="live-summary">
    <div className="row between">
      <strong>{!holding ? '空仓' : account ? '持仓 ' + account.lots + ' 手 · ' + account.exposure.toFixed(2) + '%' : '持仓中'}</strong>
      {account && <span>{holding ? '成本 ' + account.average.toFixed(2) : '可用 ' + account.cash.toLocaleString('zh-CN')} 元</span>}
    </div>
    <div className="row between live-profit">
      <span>本轮盈亏</span>
      <span>{account && <b className={changeClass(account.profit)}>{money(account.profit)}</b>} <Percent n={change} /></span>
    </div>
    <div className="row between">
      {showSale || holding ? <>
        <span>{showSale ? '本笔卖出' : '持仓浮动'}</span>
        <span>{detail != null && <b className={changeClass(detail)}>{money(detail)}</b>} <Percent n={showSale ? realized : floating} /></span>
      </> : <span>{account ? '每手 100 股，买入后下一交易日可卖' : '旧版推演 · 整仓买卖'}</span>}
    </div>
  </div>
}

export function LivePanel({ draft, tape, data, updateLive, advance }: Props) {
  const [playing, play] = useState(false)
  const [speed, changeSpeed] = useState(1)
  const ref = useRef<HTMLElement>(null)
  const { decisions, total } = draft
  const day = decisions.length + 1
  const { tick, fills, interval = 5 } = draft.live!
  const lastTick = closingTick(interval)
  const stepLabel = '快进 ' + interval + ' 分钟'
  const closed = tick === lastTick
  const last = fills.at(-1)
  const [amount, setAmount] = useState(String(last?.lots ?? 1))
  const lots = /^[1-9]\d{0,5}$/.test(amount) ? Number(amount) : 0
  const { account, quote } = data
  const pending = !tick && !quote.volume
  const sameTick = last?.tick === tick
  const noVolume = tick > 0 && data.volumes[tick - 1] === 0
  const canTrade = !closed && !sameTick && !noVolume
  const canBuy = canTrade && (account ? lots > 0 && lots <= account.maxBuy : !data.holding)
  const canSell = canTrade && (account ? lots > 0 && lots <= account.sellable : data.holding && !last)
  const go = (to: number) => {
    if (to === lastTick) play(false)
    updateLive({ tick: to, fills, interval })
  }
  const trade = (action: Fill['action']) => {
    if (action === 'buy' ? canBuy : canSell) {
      const fill = account ? { tick, action, lots } : { tick, action }
      updateLive({ tick, fills: [...fills, fill], interval })
    }
  }
  // Keep a steady cadence through a trade or size change. Always read the
  // latest committed tick and fills, never the array from when playback began.
  const autoTick = useEffectEvent(() => {
    if (document.hidden || !ref.current?.offsetWidth || document.querySelector('dialog[open],.pop')) play(false)
    else if (playing && !closed) go(tick + 1)
  })
  useEffect(() => {
    if (!playing || closed) return
    const pause = () => play(false)
    const timer = window.setInterval(autoTick, 1000 / speed)
    document.addEventListener('visibilitychange', pause)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', pause)
    }
  }, [playing, speed, closed, day])

  const tip = closed ? '当日已收盘，日 K 已更新' :
    noVolume ? '本段无成交，等待下一时点' :
    account && !lots ? '请输入正整数手数' :
    sameTick ? minuteTime(tick, interval) + (last.action === 'buy' ? ' 已买入' : ' 已卖出') +
      (last.lots ? ' ' + last.lots + ' 手' : '') + '，下一时点可继续下单' :
    account && !canSell && !canBuy ? '手数超出可买或可卖范围' :
    account && account.lots > account.sellable ? '今日买入的 ' + (account.lots - account.sellable) + ' 手，下一交易日可卖' :
    '按当前分时价模拟成交，每个时点可下单一次'

  return (
    <section ref={ref} className="card walk-panel live-panel" aria-label="分时推演">
      <div>
        <div className="row between">
          <h2>第 {day} 天 · {closed ? '收盘' : '分时'} <small>共 {total} 天</small></h2>
          <strong className="live-time">{minuteTime(tick, interval)}</strong>
        </div>
        <div className="walk-progress" aria-hidden="true">
          {Array.from({ length: total }, (_, i) => <i key={i} className={i < day - 1 || (closed && i === day - 1) ? 'done' : i === day - 1 ? 'now' : ''} />)}
        </div>
        <div className="row between live-quote">
          <span>现价 <strong className={'live-price ' + changeClass(data.move)}>{quote.price.toFixed(2)}</strong> 元</span>
          <span>较昨收 <Percent n={data.move} /></span>
        </div>
        <div className="row between live-stats">
          <span title={pending ? '暂无开盘量，' + minuteTime(1, interval) + ' 显示首段成交量' : quote.volume.toLocaleString('zh-CN') + ' 手'}>
            {closed ? '全天成交量' : '累计成交量'} <b className="live-volume">{formatLots(pending ? null : quote.volume, !closed)}</b>
          </span>
          <span title="当日累计成交股数 ÷ 昨日流通股本，按昨日流通市值和收盘价估算">
            换手率（估） <b className="live-turnover">{quote.turnover == null ? '—' : quote.turnover.toFixed(2) + '%'}</b>
          </span>
        </div>
        <OpeningContext showStock tape={tape} index={N + day - 1} />
      </div>
      <LiveChart interval={interval} prices={data.prices} volumes={data.volumes} previous={data.previous}
        trades={data.receipts} animateMs={playing ? 900 / speed : 0} />
      <div className="live-transport">
        <button className="live-play" disabled={closed} onClick={() => play(!playing)}>
          {playing ? <Pause size={15} /> : <Play size={15} />}{playing ? '暂停' : '播放'}
        </button>
        <select aria-label="播放速度" value={speed} onChange={e => changeSpeed(+e.target.value)}>
          {[0.5, 1, 2, 4, 8].map(v => <option key={v} value={v}>{v}×</option>)}
        </select>
        <button aria-label={stepLabel} title={stepLabel} disabled={closed} onClick={() => { play(false); go(tick + 1) }}>
          <FastForward size={15} />{interval} 分钟
        </button>
        <button disabled={closed} onClick={() => go(lastTick)}><SkipForward size={15} />到收盘</button>
      </div>
      <Balance data={data} justSold={sameTick && last.action === 'sell'} />
      {account && !closed && <div className="live-size">
        <div className="live-lots">
          <button aria-label="减少一手" disabled={lots <= 1} onClick={() => setAmount(String(lots - 1))}><Minus size={15} /></button>
          <label>
            <input aria-label="交易手数" inputMode="numeric" maxLength={6} value={amount} onFocus={e => e.target.select()}
              onChange={e => setAmount(e.target.value)} />手
          </label>
          <button aria-label="增加一手" disabled={lots >= 999999} onClick={() => setAmount(String(lots + 1))}><Plus size={15} /></button>
        </div>
        <button className="live-max-buy" title="填入最大可买手数" disabled={!account.maxBuy}
          onClick={() => setAmount(String(account.maxBuy))}>可买 <b>{account.maxBuy}</b> 手</button>
        <button className="live-max-sell" title="填入全部可卖手数" disabled={!account.sellable}
          onClick={() => setAmount(String(account.sellable))}>可卖 <b>{account.sellable}</b> 手</button>
      </div>}
      <div className="live-order">
        {closed ? <button className="primary" onClick={advance}>
          {day === total ? '查看复盘' : '下一交易日'} <ArrowRight size={17} />
        </button> : <>
          <button aria-label="买入" className="live-buy" disabled={!canBuy} onClick={() => trade('buy')}>买入{account && lots > 0 && ' ' + lots + ' 手'}</button>
          <button aria-label="卖出" className="live-sell" disabled={!canSell} onClick={() => trade('sell')}>卖出{account && lots > 0 && ' ' + lots + ' 手'}</button>
        </>}
      </div>
      <small className="live-tip">{tip}</small>
    </section>
  )
}
