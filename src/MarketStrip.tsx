import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { Tape } from './types'
import { boardNames, changeClass, signed } from './engine.ts'
import { backdrop, openingBackdrop } from './context.ts'
import { formatAmount } from './market.ts'
import { Modal } from './ui.tsx'
import { auctionAt, closingTick, hasIntraday, minuteTime, replayInterval, visibleMinutes } from './intraday.ts'
import './context.css'

function Rate({ n }: { n: number }) {
  return <b className={changeClass(n)}>{signed(n)}</b>
}
const size = (n?: number) => n == null ? '暂无' : n.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' 亿'

export function OpeningContext({ tape, index, showStock }: { tape: Tape; index: number; showStock?: boolean }) {
  const m = openingBackdrop(tape, index)
  if (!m) return null
  const auction = tape.kind === 'stock' ? auctionAt(tape.symbol, tape.bars[index][0]) : undefined
  const previousVolume = tape.bars[index - 1][5]
  return <div className="opening-context">
    {showStock && <span>个股开盘 <Rate n={(tape.bars[index][1] / tape.bars[index - 1][4] - 1) * 100} /></span>}
    <span>上证开盘 <Rate n={m.sh} /></span><span>深成开盘 <Rate n={m.sz} /></span>
    {tape.kind === 'stock' && (!showStock || auction != null) && <span>竞价量 {auction == null ? '暂无' : auction.toLocaleString('zh-CN') + ' 手'}</span>}
    {auction != null && previousVolume > 0 && <span>占昨量 {(auction / previousVolume * 100).toFixed(2)}%</span>}
  </div>
}

export function MinuteReplay({ symbol, date, base }: { symbol: string; date: string; base: number }) {
  const [count, pick] = useState(1)
  const interval = replayInterval(symbol, date)
  const end = closingTick(interval)
  const auctionLots = auctionAt(symbol, date)
  const { prices, volumes: vol } = visibleMinutes(symbol, date, base, count, interval)
  const bars = prices.slice(1).map(p => (p / base - 1) * 100)
  const max = Math.max(.1, ...bars.map(Math.abs))
  const maxVolume = Math.max(...vol, 1)
  const label = minuteTime(count, interval)
  const dx = 376 / end
  const x = (i: number) => 6 + dx * i
  const y = (v: number) => 66 - v * 60 / max
  return <section className="minute-replay">
    <div className="row between"><h3>{interval} 分钟回放</h3><b>{label}　<Rate n={bars[count - 1]} /></b></div>
    {auctionLots != null && <small>09:25 竞价成交 {auctionLots.toLocaleString('zh-CN')} 手，已计入首段。</small>}
    <svg viewBox="0 0 388 180" role="img" aria-label={label + ' 相对开盘价变化及分段成交量'}>
      <path d="M0 66H388 M194 0V180" stroke="var(--line-strong)" strokeDasharray="4 4"/>
      <polyline fill="none" stroke="var(--ma10)" strokeWidth="2"
        points={'6,66 ' + bars.map((v, i) => x(i + 1) + ',' + y(v)).join(' ')} />
      <circle cx={x(count)} cy={y(bars[count - 1])} r="3" fill="var(--ma10)" />
      {vol.map((v, i) => <rect key={i} x={x(i + 1) - dx * .4} width={dx * .8} height={v / maxVolume * 44}
        y={180 - v / maxVolume * 44} fill={bars[i] >= (bars[i-1] ?? 0) ? 'var(--red)' : 'var(--green)'} />)}
    </svg>
    <div className="row between"><small>09:30</small><small>午休</small><small>15:00</small></div>
    <input aria-label="分时进度" type="range" min="1" max={end} value={count} onChange={e => pick(+e.target.value)} />
    <div className="row between">
      <button className="secondary" disabled={count === 1} onClick={() => pick(count - 1)}>上一步</button>
      <button className="secondary" disabled={count === end} onClick={() => pick(count + 1)}>再看 {interval} 分钟</button>
      <button className="secondary" onClick={() => pick(count === end ? 1 : end)}>
        {count === end ? '重看' : '看全天'}
      </button>
    </div>
    <small>相对当日开盘价 · 本段 {vol[count - 1].toLocaleString('zh-CN')} 手 · 仅回看已公开的交易日</small>
  </section>
}

export function MarketStrip({ tape, index, marketOnly = false, previous = false }: {
  tape: Tape; index: number; marketOnly?: boolean; previous?: boolean
}) {
  const [show, toggle] = useState(false)
  const m = backdrop(tape, index)
  if (!m) return null
  const stock = !marketOnly && tape.kind === 'stock'
  const bar = tape.bars[index]
  const minute = stock && hasIntraday(tape.symbol, bar[0])
  const peers = stock || (marketOnly && tape.theme === '同行对照') ? m.peers : []
  return <>
    <button className="market-strip" aria-label="查看市场环境" onClick={() => toggle(true)}>
      <span>{previous && '昨收 · '}沪深成交额 <b>{formatAmount(m.amount)}</b></span>
      <span title="沪深成交额除以前 5 个交易日的平均成交额">较前 5 日均值 <b>{m.ratio === null ? '—' : m.ratio.toFixed(2) + ' 倍'}</b></span>
      {stock ? <>
        <span>流通市值 <b>{size(m.capital?.float)}</b></span>
        <span>总市值 <b>{size(m.capital?.total)}</b></span>
      </> : <>
        <span>上证 <Rate n={m.sh} /></span><span>深成 <Rate n={m.sz} /></span>
      </>}
      <span className="market-link">{minute ? '环境 · 分时' : '市场环境'}<ChevronRight size={14} /></span>
    </button>
    {show && <Modal label={previous ? '市场环境 · 昨日收盘' : '市场环境'} className="market-detail" onClose={() => toggle(false)}>
      <h3>沪深成交额</h3>
      <p>上证 <Rate n={m.sh} />　深成 <Rate n={m.sz} /></p>
      <p>沪市 {formatAmount(m.shAmount)}，深市 {formatAmount(m.szAmount)}。</p>
      <p>合计 {formatAmount(m.amount)}
        {m.amount !== null && m.previousAmount !== null && <>，较上一日 <Rate n={(m.amount / m.previousAmount - 1) * 100} /></>}
        {m.ratio !== null && <>，为前 5 日均值的 {m.ratio.toFixed(2)} 倍</>}。</p>
      <small>成交额按上证综指和深证综指日线合计，以人民币计，不含北交所。涨跌幅使用上证综指和深证成指。</small>
      <h3>题库样本 · {m.count} 只</h3>
      <div className="market-bar" aria-hidden="true"><i style={{ width: m.up / m.count * 100 + '%' }} /><i style={{ width: m.down / m.count * 100 + '%' }} /></div>
      <div className="row between"><b className="red">上涨 {m.up}</b><span>持平 {m.count - m.up - m.down}</span><b className="green">下跌 {m.down}</b></div>
      {m.board && (stock || tape.theme !== '同行对照') && <p className="market-board">
        {boardNames[tape.board]}样本中 {m.board.up} / {m.board.count} 只上涨
        {stock && m.board.rank != null && <>，本题涨跌幅排第 {m.board.rank}</>}。
      </p>}
      <small>只统计题库中有相邻两日行情的个股，存在样本偏差，不代表全市场。</small>
      {stock && <><h3>当日收盘规模</h3><p>流通 A 股市值 {size(m.capital?.float)}　总市值 {size(m.capital?.total)}</p></>}
      {peers.length > 0 && <>
        <h3>{m.group} · 同期对照</h3>
        <div className="peer-list">{peers.map((v, i) => <span key={v.symbol}>
          {stock && v.symbol === tape.symbol ? '本题' : '样本 ' + (i + 1)}　<Rate n={v.change} />
        </span>)}</div>
        <small>固定产业样本按当日涨跌排序，未还原历史热门概念及成分变迁。</small>
      </>}
      {minute && <MinuteReplay key={bar[0]} symbol={tape.symbol} date={bar[0]} base={bar[1]} />}
    </Modal>}
  </>
}
