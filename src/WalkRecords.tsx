import { useState } from 'react'
import { ArrowRight, ChevronRight, History, Search, Star } from 'lucide-react'
import { boardNames, changeClass, judgmentDate, signed } from './engine.ts'
import { actionText, planResponses, type WalkRow } from './walk.ts'
import { GrowthReview, type ReviewOptions } from './GrowthReview.tsx'
import './walkRecords.css'

type Props = {
  active?: boolean
  items: WalkRow[]
  stars: string[]
  toggle: (caseId: string) => void
  detail: (e: WalkRow) => void
  start: () => void
}

function Empty({ start }: Pick<Props, 'start'>) {
  return (
    <section className="empty card">
      <History size={34} />
      <h2>还没有逐日推演记录</h2>
      <p>完成一轮后，可以回看每天的选择和次日开盘的模拟结果。</p>
      <button className="primary" onClick={start}>开始逐日推演 <ArrowRight /></button>
    </section>
  )
}

const position = ({ summary }: WalkRow) =>
  !summary.trades.length ? '全程空仓' : summary.holding ? '期末持仓' : '已离场'

function Change({ value }: { value: number }) {
  return <b className={changeClass(value)}>{signed(value)}</b>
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
    if (filter === '收藏' ? !stars.includes(e.caseId) : filter !== '全部' && filter !== position(e)) return false
    if ((period && e.total !== Number(period)) || (board && e.tape.board !== board)) return false
    if (!terms[0]) return true
    const { tape } = e
    const text = [
      tape.name, tape.symbol, tape.legacySymbol, boardNames[tape.board], tape.theme, judgmentDate(tape),
      position(e), e.day, e.reflection, ...e.decisions.map((d) => actionText[d.action] + ' ' + d.note),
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
              <option value="5">5 日</option>
              <option value="10">10 日</option>
            </select>
          </div>
          <div className="row filters">
            {['全部', '全程空仓', '期末持仓', '已离场', '收藏'].map((name) => (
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
              <button className="record-info" onClick={() => detail(e)}>
                <span><b>{e.tape.name}</b><small>{e.tape.symbol} · {e.tape.theme}</small></span>
                <span>{position(e)}<small>推演 {e.total} 日</small></span>
                <span className="ellipsis">
                  {e.decisions.map((d) => actionText[d.action]).join(' · ')}
                  <small>{e.reflection || e.decisions.find((d) => d.note)?.note || '查看逐日选择'}</small>
                </span>
                <span><Change value={e.summary.change} /><small>模拟盈亏</small></span>
                <span className="when">{e.day}<small>起始日 {judgmentDate(e.tape)}</small></span>
                <ChevronRight size={17} />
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

export function WalkGrowth({ active = true, items, detail, start, review }: Props & { review: ReviewOptions }) {
  const [firstOnly, setFirst] = useState(true)
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(12)
  if (!active) return null
  // Entries arrive newest first. Retain the earliest run for each tape.
  const first = new Map(items.map((e) => [e.caseId, e]))
  const rows = firstOnly ? items.filter((e) => first.get(e.caseId) === e) : items
  const entered = rows.filter((e) => e.summary.trades.length)
  const responses = planResponses(rows)
  const exits = rows.flatMap((entry) =>
    entry.decisions.flatMap(({ action, note }, i) => {
      if (action !== 'stop' && action !== 'take' && action !== 'sell') return []
      const { steps } = entry.summary
      return [{ entry, action, note, i, floating: steps[i - 1]?.floating, trade: steps[i].trade }]
    }).reverse(),
  )
  const shown = exits.filter((x) => !filter || x.action === filter)
  return (
    <>
      <div className="page-title row between">
        <h1>成长分析</h1>
        {!!items.length && (
          <div className="filters row">
            <button aria-pressed={firstOnly} onClick={() => setFirst(true)}>只看首答</button>
            <button aria-pressed={!firstOnly} onClick={() => setFirst(false)}>全部推演</button>
          </div>
        )}
      </div>
      {!!items.length && (
        <div className="stat-grid">
          <section className="card stat">
            <span>已练题目</span><strong>{first.size}</strong><small>计入 {rows.length} 轮推演</small>
          </section>
          <section className="card stat">
            <span>有买入的轮次</span><strong>{entered.length}</strong><small>全程空仓 {rows.length - entered.length} 轮</small>
          </section>
          {(['stop', 'take'] as const).map((action) => {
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
      {!items.length ? <Empty start={start} /> : (
        <>
          <section className="card walk-responses">
            <h2>触线后的决定</h2>
            <p>每笔持仓的止损线和止盈线各看首次收盘触线。最后一天没有下一次决策，单独排除。</p>
            <table>
              <thead><tr><th>退出计划</th><th>继续持有</th><th>选择离场</th><th>其中未成交</th></tr></thead>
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
          </section>
          <section className="card table-card walk-exits">
            <div className="row between">
              <h2>离场回看</h2>
              <select aria-label="离场方式" value={filter} onChange={(e) => setFilter(e.target.value)}>
                <option value="">全部方式</option>
                {exitActions.map((action) => <option key={action} value={action}>{actionText[action]}</option>)}
              </select>
            </div>
            <p>对比做决定时的持仓盈亏与次日开盘的模拟盈亏。点击记录回看当时的量价变化。</p>
            {shown.slice(0, limit).map(({ entry, action, note, i, floating, trade }) => (
              <button className="walk-exit" key={entry.id + '/' + i} onClick={() => detail(entry)}>
                <span><b>{entry.tape.name}</b><small>{entry.day}</small></span>
                <span>{actionText[action]}<small>T+{i} 收盘</small></span>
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
          </section>
        </>
      )}
    </>
  )
}
