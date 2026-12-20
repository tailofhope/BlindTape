import { useState } from 'react'
import { ArrowRight, ChevronRight, History, Search, Star } from 'lucide-react'
import { N, boardNames, changeClass, judgmentDate, signed } from './engine.ts'
import { minuteTime } from './intraday.ts'
import { money } from './lots.ts'
import {
  actionText, bearishResult, dayLabel, feedbackLabels, isFeedback, openingFeedback, openingReference, orderLabel,
  planResponses, referenceLabels, responseLabel, walkLengths, type WalkRow,
} from './walk.ts'
import { GrowthReview, type ReviewOptions } from './GrowthReview.tsx'
import { hasAccountDecision } from './growthData.ts'
import './walkRecords.css'

type Props = {
  active?: boolean
  items: WalkRow[]
  stars: string[]
  toggle: (caseId: string) => void
  detail: (e: WalkRow, day?: number) => void
  start: () => void
}

function Empty({ start }: Pick<Props, 'start'>) {
  return (
    <section className="empty card">
      <History size={34} />
      <h2>还没有逐日推演记录</h2>
      <p>完成一轮后，可以回看每天的操作、模拟结果和开盘观察。</p>
      <button className="primary" onClick={start}>开始逐日推演 <ArrowRight /></button>
    </section>
  )
}

const position = (row: WalkRow) =>
  !hasAccountDecision(row) ? '仅观察' : !row.summary.trades.length ? '全程空仓' : row.summary.holding ? '期末持仓' : '已离场'

const choices = ['join', 'wait', 'pass'] as const
const choiceNames = choices.map((key) => feedbackLabels[key])
const legacyOnly = (row: WalkRow) => row.decisions.every((d) => !!d.forecast)

// A day may contain multiple orders on either side. Use normalized chart
// prices for comparisons and only the recorded RMB price for cash amounts.
function sessionTrades(row: WalkRow) {
  const { bars } = row.tape
  const normalizedClose = (i: number) => bars[i][4] / bars[0][4] * 100
  return row.summary.trades.flatMap(({ action, day, tick, interval, price, change, lots, yuan, profit }, tradeIndex) => {
    if (tick === undefined) return []
    const index = N + day - 1
    return [{
      row, day, tradeIndex, lots, yuan, profit, time: minuteTime(tick, interval), date: bars[index][0], side: action === 'buy' ? '买入' : '卖出',
      relative: (price / normalizedClose(index - 1) - 1) * 100,
      result: action === 'buy' ? (normalizedClose(index) / price - 1) * 100 : change,
      label: action === 'buy' ? '买至收' : '卖出盈亏',
    }]
  })
}

function RecordSummary({ row }: { row: WalkRow }) {
  const legacy = legacyOnly(row)
  const bearish = bearishResult(row)
  const { account } = row.summary
  const observations = row.decisions.filter((d) => d.feedback).length
  const note = row.reflection || (bearish && row.decisions[bearish.from].note) || row.decisions.find((d) => d.feedback?.reason)?.feedback?.reason ||
    row.decisions.find((d) => d.forecast?.reason)?.forecast?.reason || row.decisions.find((d) => d.note)?.note
  const sequence = bearish ? dayLabel(bearish.from) + ' 收盘看空 · 跳过 ' + (row.total - bearish.from) + ' 日' : row.decisions.map((d, i) => {
    if (d.feedback) return feedbackLabels[d.feedback.choice]
    if (d.fills?.length) return d.fills.map(({ action, lots }) =>
      (action === 'buy' ? '买入' : '卖出') + (lots === undefined ? '' : ' ' + lots + ' 手')).join('、')
    return orderLabel(d, row.summary.steps[i - 1]?.floating !== undefined)
  }).join(' · ')
  return (
    <>
      <span>{legacy ? '旧版记录' : bearish?.verdict ?? position(row)}<small>{account?.lots ? account.lots + ' 手' : '推演 ' + row.total + ' 日'}</small></span>
      <span className="ellipsis" title={sequence}>
        {sequence}
        <small>{note || '查看逐日选择'}</small>
      </span>
      {legacy ? <span>查看复盘<small>仅回看</small></span> :
        bearish && !row.summary.trades.length ? <span><Change value={bearish.change} /><small>区间涨跌</small></span> :
        observations === row.total ? <span>开盘观察<small>{observations} 次选择</small></span> :
        account ? <span className="walk-record-pnl"><Profit value={account.profit} /><small>本轮 <Change value={row.summary.change} /></small></span> :
          <span><Change value={row.summary.change} /><small>模拟盈亏</small></span>}
    </>
  )
}

function Change({ value }: { value: number }) {
  return <b className={changeClass(value)}>{signed(value)}</b>
}

function Profit({ value }: { value: number }) {
  return <b className={'walk-profit ' + changeClass(value)}>{money(value)}</b>
}

function FillSummary({ row }: { row: WalkRow }) {
  const fills = sessionTrades(row)
  if (!fills.length) return null
  const visible = row.summary.account ? fills.slice(-3) : fills
  return (
    <span className="walk-fills">
      {fills.length > visible.length && <span>共 {fills.length} 笔，最近 3 笔</span>}
      {visible.map(({ time, day, side, label, result, lots, yuan, profit, tradeIndex }) => (
        <span className="walk-fill" key={tradeIndex}>
          {dayLabel(day)} {time} {side}{lots !== undefined && ' ' + lots + ' 手'}{yuan !== undefined && ' · ' + yuan.toFixed(2) + ' 元/股'}
          {' · '}{label} {profit !== undefined && <Profit value={profit} />} {result === undefined ? '—' : <Change value={result} />}
        </span>
      ))}
    </span>
  )
}

export function WalkHistory({ active = true, items, stars, toggle, detail, start }: Props) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('全部')
  const [period, setPeriod] = useState('')
  const [board, setBoard] = useState('')
  const [limit, setLimit] = useState(24)
  if (!active) return null
  const terms = search.trim().toLowerCase().split(/\s+/)
  const rows = items.filter((e) => {
    if (filter === '收藏' ? !stars.includes(e.caseId) :
      filter === '开盘观察' ? !isFeedback(e) : filter !== '全部' && filter !== position(e)) return false
    if ((period && e.total !== Number(period)) || (board && e.tape.board !== board)) return false
    if (!terms[0]) return true
    const { tape } = e
    const text = [
      tape.name, tape.symbol, tape.legacySymbol, boardNames[tape.board], tape.theme, judgmentDate(tape),
      position(e), e.day, e.reflection, bearishResult(e)?.verdict, ...e.decisions.flatMap((d, i) => {
        if (e.bearishFrom !== undefined && i >= e.bearishFrom) return ['跳过', d.note, tape.bars[N + i][0], dayLabel(i + 1)]
        if (d.feedback) return ['开盘观察', feedbackLabels[d.feedback.choice], referenceLabels[d.feedback.reference],
          d.feedback.reason, d.note, tape.bars[N + i][0]]
        if (d.fills) return ['分时', d.note, tape.bars[N + i][0], dayLabel(i + 1),
          ...d.fills.flatMap(({ tick, action, lots }) => [minuteTime(tick, d.interval), actionText[action], lots !== undefined && lots + ' 手']),
          !d.fills.length && actionText[d.action]]
        const held = e.summary.steps[i - 1]?.floating !== undefined
        return [d.forecast && '旧版', orderLabel(d, held), d.note, d.forecast?.reason, d.forecast && responseLabel(d.forecast.response, held),
          openingFeedback(d, e.summary.steps[i])?.label]
      }),
    ].join(' ').toLowerCase()
    return terms.every((s) => text.includes(s))
  })
  return (
    <>
      <div className="page-title row between">
        <h1>训练记录</h1>
        <span className="muted">共 {items.length} 轮推演</span>
      </div>
      {!items.length ? <Empty start={start} /> : (
        <section className="card table-card walk-history">
          <div className="row search-row">
            <label className="search">
              <Search size={18} />
              <input type="search" placeholder="搜索标的、日期、操作或笔记" aria-label="搜索推演记录"
                value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <select aria-label="筛选板块" value={board} onChange={(e) => setBoard(e.target.value)}>
              <option value="">全部板块</option>
              {Object.entries(boardNames).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
            </select>
            <select aria-label="推演天数" value={period} onChange={(e) => setPeriod(e.target.value)}>
              <option value="">全部天数</option>
              {walkLengths.map(n => <option key={n} value={n}>{n} 日</option>)}
            </select>
          </div>
          <div className="row filters">
            {['全部', '全程空仓', '期末持仓', '已离场', '开盘观察', '收藏'].map((name) => (
              <button key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}>{name}</button>
            ))}
            <small>{rows.length} 条</small>
          </div>
          {rows.slice(0, limit).map((e) => (
            <div key={e.id} className="record">
              <button className={'icon ' + (stars.includes(e.caseId) ? 'starred' : '')}
                aria-label={stars.includes(e.caseId) ? '取消收藏' : '收藏'} onClick={() => toggle(e.caseId)}>
                <Star />
              </button>
              <button className={'record-info' + (isFeedback(e) ? ' with-feedback' : '') + (e.summary.account ? ' with-account' : '')} onClick={() => detail(e)}>
                <span><b>{e.tape.name}</b><small>{e.tape.symbol} · {e.tape.theme}</small></span>
                <RecordSummary row={e} />
                <span className="when">{e.day}<small>起始日 {judgmentDate(e.tape)}</small></span>
                <ChevronRight size={17} />
                <FillSummary row={e} />
              </button>
            </div>
          ))}
          {!rows.length && <p className="no-match">没有匹配的记录</p>}
          {rows.length > limit && (
            <button className="secondary more" onClick={() => setLimit(limit + 24)}>加载更多</button>
          )}
        </section>
      )}
    </>
  )
}

const exitActions = ['stop', 'take', 'sell'] as const

function FeedbackReview({ rows, detail }: { rows: WalkRow[]; detail: Props['detail'] }) {
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(12)
  const observations = rows.flatMap((row) => row.decisions.flatMap((d, i) => {
    if (!d.feedback) return []
    const { choice, reference, reason } = d.feedback
    return [{
      row, day: i + 1, choice, reference, reason,
      relative: openingReference(row.tape, i, reference).distance, move: row.summary.steps[i].intraday,
    }]
  }).reverse())
  const shown = observations.filter(({ choice }) => !filter || feedbackLabels[choice] === filter)
  return (
    <>
      <section className="card walk-responses opening-breakdown">
        <div className="row between">
          <h2>开盘选择与收盘走势</h2>
          <small>{rows.length} 轮 · {observations.length} 次选择</small>
        </div>
        <p>仅统计开盘观察。参与、等待和放弃均不改变仓位，表中涨跌按当天收盘与开盘比较。</p>
        <table>
          <thead><tr><th>开盘选择</th><th>次数</th><th>收涨</th><th>持平</th><th>收跌</th></tr></thead>
          <tbody>
            {choices.map((choice) => {
              const group = observations.filter((o) => o.choice === choice)
              return (
                <tr key={choice}>
                  <th scope="row">{feedbackLabels[choice]}</th><td>{group.length}</td>
                  <td>{group.filter((o) => o.move > 0).length}</td>
                  <td>{group.filter((o) => o.move === 0).length}</td>
                  <td>{group.filter((o) => o.move < 0).length}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>
      <section className="card table-card walk-exits feedback-history">
        <div className="row between">
          <h2>逐日选择回看</h2>
          <select aria-label="筛选开盘选择" value={filter} onChange={(e) => { setFilter(e.target.value); setLimit(12) }}>
            <option value="">全部选择</option>
            {choiceNames.map((name) => <option key={name}>{name}</option>)}
          </select>
        </div>
        <p>对照开盘价相对所选参考位的变化，再看当天从开盘到收盘的涨跌。点击一行回看原图。</p>
        {shown.slice(0, limit).map(({ row, day, choice, reference, reason, relative, move }) => (
          <button className="feedback-entry" key={row.id + '/' + day} onClick={() => detail(row, day)}>
            <span><b>{row.tape.name}</b><small>{row.tape.bars[N + day - 1][0]}</small></span>
            <span>{feedbackLabels[choice]}<small>{dayLabel(day)} 开盘</small></span>
            <span><Change value={relative} /><small>较{referenceLabels[reference]}</small></span>
            <span><Change value={move} /><small>开至收</small></span>
            <span>{reason || '查看当日选择'}</span>
            <ChevronRight size={17} />
          </button>
        ))}
        {!shown.length && <p className="no-match">没有匹配的开盘选择</p>}
        {shown.length > limit && (
          <button className="secondary more" onClick={() => setLimit(limit + 12)}>加载更多</button>
        )}
      </section>
    </>
  )
}

function EntryReview({ rows, detail }: { rows: WalkRow[]; detail: Props['detail'] }) {
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(8)
  const entries = rows.flatMap((row) => row.decisions.slice(0, row.bearishFrom).flatMap((d, i) => {
    if (d.feedback || d.fills || (d.action !== 'watch' && d.action !== 'buy')) return []
    const { steps } = row.summary
    const adding = steps[i - 1]?.floating !== undefined
    const action = adding ? '加仓' : actionText[d.action]
    return [{ row, i, d, step: steps[i], adding, action }]
  }).reverse())
  const shown = entries.filter(({ action }) => !filter || filter === action)
  return (
    <section className="card table-card walk-exits walk-entries">
      <div className="row between">
        <h2>入场与观望回看</h2>
        <select aria-label="筛选入场决策" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">全部选择</option>
          {['买入', '加仓', '观望'].map((k) => <option key={k}>{k}</option>)}
        </select>
      </div>
      <p>开盘涨跌相对昨收，开至收只看当日走势。观望不计盈亏，无量或一字上涨会标记买入受限。</p>
      {shown.slice(0, limit).map(({ row, i, d, step, adding }) => (
        <button className="walk-entry" key={row.id + '/' + i} onClick={() => detail(row)}>
          <span><b>{row.tape.name}</b><small>{row.day}</small></span>
          <span>{orderLabel(d, adding)}<small>{dayLabel(i)} 收盘</small></span>
          <span><Change value={step.gap} /><small>次日开盘</small></span>
          <span><Change value={step.intraday} />
            <small>{step.buyBlocked ? d.action === 'watch' ? '买入受限' : '未成交' : '开至收'}</small>
          </span>
          <span>{d.note || '查看推演'}</span>
          <ChevronRight size={17} />
        </button>
      ))}
      {!shown.length && <p className="no-match">没有匹配的入场决策</p>}
      {shown.length > limit && (
        <button className="secondary more" onClick={() => setLimit(limit + 12)}>加载更多</button>
      )}
    </section>
  )
}

function SessionReview({ fills, detail }: { fills: ReturnType<typeof sessionTrades>; detail: Props['detail'] }) {
  const [limit, setLimit] = useState(12)
  return (
    <section className="card table-card walk-exits session-review">
      <div className="row between">
        <h2>分时成交回看</h2>
        <small>共 {fills.length} 笔</small>
      </div>
      <p>成交涨跌相对昨收。买至收看买入后到当天收盘的走势，卖出盈亏只计算当笔卖出的部分。</p>
      {fills.slice(0, limit).map(({ row, date, day, time, side, relative, result, label, lots, yuan, profit, tradeIndex }) => (
        <button className={'walk-fill-row' + (lots !== undefined ? ' with-lots' : '')}
          key={row.id + '/' + tradeIndex} onClick={() => detail(row, day)}>
          <span><b>{row.tape.name}</b><small>{date}</small></span>
          <span>{side}{lots !== undefined && ' ' + lots + ' 手'}<small>{dayLabel(day)} {time}</small></span>
          <span>{yuan !== undefined ? <>{yuan.toFixed(2)} 元/股<small>较昨收 <Change value={relative} /></small></> :
            <><Change value={relative} /><small>较昨收</small></>}</span>
          <span>{profit !== undefined ? <><Profit value={profit} /><small>{label} {result !== undefined && <Change value={result} />}</small></> :
            <>{result === undefined ? '—' : <Change value={result} />}<small>{label}</small></>}</span>
          <span>{row.decisions[day - 1].note || '查看当日分时'}</span>
          <ChevronRight size={17} />
        </button>
      ))}
      {!fills.length && <p className="no-match">本组推演还没有分时成交。</p>}
      {fills.length > limit && (
        <button className="secondary more" onClick={() => setLimit(limit + 12)}>加载更多</button>
      )}
    </section>
  )
}

export function WalkGrowth({ active = true, items, detail, start, review }: Props & { review: ReviewOptions }) {
  const [firstOnly, setFirst] = useState(true)
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(12)
  if (!active) return null
  // Old numeric forecasts are available in history, but cannot consume a tape's first walk.
  const eligible = items.filter((e) => !legacyOnly(e))
  const first = new Map(eligible.map((e) => [e.caseId, e]))
  const rows = firstOnly ? eligible.filter((e) => first.get(e.caseId) === e) : eligible
  const observed = rows.filter(isFeedback)
  const title = (
    <div className="page-title row between">
      <h1>成长分析</h1>
      {!!eligible.length && (
        <div className="filters row">
          <button aria-pressed={firstOnly} onClick={() => setFirst(true)}>只看首答</button>
          <button aria-pressed={!firstOnly} onClick={() => setFirst(false)}>全部推演</button>
        </div>
      )}
    </div>
  )
  const accounts = rows.filter(hasAccountDecision)
  const entered = accounts.filter((e) => e.summary.trades.length)
  const hasSessions = rows.some((row) => row.decisions.some((d) => d.fills !== undefined))
  const hasOrders = rows.some((row) => row.decisions.slice(0, row.bearishFrom).some((d) => !d.feedback && !d.fills))
  const fills = rows.flatMap(sessionTrades)
  const responses = planResponses(rows)
  const exits = rows.flatMap((entry) =>
    entry.decisions.flatMap(({ action, note, fills }, i) => {
      if (fills || (action !== 'stop' && action !== 'take' && action !== 'sell')) return []
      const { steps } = entry.summary
      return [{ entry, action, note, i, floating: steps[i - 1]?.floating, trade: steps[i].trade }]
    }).reverse(),
  )
  const shown = exits.filter((x) => !filter || x.action === filter)
  return (
    <>
      {title}
      {items.length !== eligible.length && (
        <p className="walk-legacy-note">旧版记录可在训练记录中回看，不计入成长分析。</p>
      )}
      {!!rows.length && (
        <div className="stat-grid">
          <section className="card stat">
            <span>已练题目</span><strong>{first.size}</strong><small>计入 {rows.length} 轮推演</small>
          </section>
          <section className="card stat">
            <span>有买入的轮次</span><strong>{entered.length}</strong>
            <small>全程空仓 {accounts.length - entered.length} 轮{rows.length > accounts.length && ' · 仅观察 ' + (rows.length - accounts.length) + ' 轮'}</small>
          </section>
          {hasSessions ? ['买入', '卖出'].map((side) => {
            const trades = fills.filter((fill) => fill.side === side)
            return (
              <section className="card stat" key={side}>
                <span>分时{side}</span>
                <strong>{trades.length}</strong>
                <small>{side === '买入' ? '买至收上涨' : '卖出盈利'} {trades.filter((t) => (t.result ?? 0) > 0).length} 笔</small>
              </section>
            )
          }) : (['stop', 'take'] as const).map((action) => {
            const attempts = exits.filter((x) => x.action === action)
            return (
              <section className="card stat" key={action}>
                <span>{actionText[action]}模拟成交</span>
                <strong>{attempts.filter((x) => x.trade).length}</strong>
                <small>共选择 {attempts.length} 次</small>
              </section>
            )
          })}
        </div>
      )}
      <GrowthReview {...review} firstOnly={firstOnly} input={{ mode: 'walk', rows }} />
      {!rows.length ? <Empty start={start} /> : (
        <>
          {hasSessions && <SessionReview fills={fills} detail={detail} />}
          {hasOrders && <section className="card walk-responses">
            <h2>触线后的决定</h2>
            <p>每段持仓只看首次收盘触线时的决定。最后一天、开盘观察和分时操作不计。加仓计入持有，减仓计入卖出。</p>
            <table>
              <thead><tr><th>退出计划</th><th>继续持有</th><th>选择卖出</th><th>其中未成交</th></tr></thead>
              <tbody>
                {(['stop', 'take'] as const).map((key) => {
                  const { held, filled, blocked } = responses[key]
                  return (
                    <tr key={key}>
                      <th scope="row">{actionText[key]}线</th>
                      {held + filled + blocked
                        ? <><td>{held} 次</td><td>{filled + blocked} 次</td><td>{blocked} 次</td></>
                        : <td colSpan={3}>暂无可回看的触线记录</td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>}
          {!!observed.length && <FeedbackReview rows={observed} detail={detail} />}
          {hasOrders && <EntryReview rows={rows} detail={detail} />}
          {hasOrders && <section className="card table-card walk-exits">
            <div className="row between">
              <h2>离场回看</h2>
              <select aria-label="离场方式" value={filter} onChange={(e) => setFilter(e.target.value)}>
                <option value="">全部方式</option>
                {exitActions.map((action) => <option key={action} value={action}>{actionText[action]}</option>)}
              </select>
            </div>
            <p>对比做决定时的持仓浮动与次日开盘卖出部分的模拟盈亏。点击记录回看当时的量价变化。</p>
            {shown.slice(0, limit).map(({ entry, action, note, i, floating, trade }) => (
              <button className="walk-exit" key={entry.id + '/' + i} onClick={() => detail(entry)}>
                <span><b>{entry.tape.name}</b><small>{entry.day}</small></span>
                <span>{orderLabel(entry.decisions[i], true)}<small>T+{i} 收盘</small></span>
                <span>{floating === undefined ? '—' : <Change value={floating} />}<small>决策时</small></span>
                <span>{trade?.change === undefined ? '未成交' : <Change value={trade.change} />}<small>次日开盘</small></span>
                <span>{note || '查看推演'}</span>
                <ChevronRight size={17} />
              </button>
            ))}
            {!shown.length && (
              <p className="no-match">{exits.length ? '没有匹配的离场记录' : '本组推演还没有做过卖出决定。'}</p>
            )}
            {shown.length > limit && (
              <button className="secondary more" onClick={() => setLimit(limit + 12)}>加载更多</button>
            )}
          </section>}
        </>
      )}
    </>
  )
}
