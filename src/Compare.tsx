import { useState } from 'react'
import { ArrowRight, Check, ChevronRight, History, RefreshCw, Search } from 'lucide-react'
import { N, changeClass, judgmentDate, signed } from './engine.ts'
import { openingBackdrop } from './context.ts'
import {
  isHit, isLegacy, strengthRows,
  type Choice, type CompareDraft, type CompareEntry, type CompareGroup,
} from './compare.ts'
import { MarketStrip } from './MarketStrip.tsx'
import { CompareChart } from './CompareChart.tsx'
import './compare.css'

const labels = ['A', 'B', 'C', '全部放弃']
const steps = ['收盘初选', '次日开盘复选', '三日复盘']
type Rows = ReturnType<typeof strengthRows>
type PanelProps = {
  group: CompareGroup
  draft: CompareDraft
  result?: CompareEntry
  history: boolean
  edit: (patch: Partial<CompareDraft>) => void
  advance: () => void
  next: () => void
  skip: () => void
}

function Decision({ draft, edit, advance }: Pick<PanelProps, 'draft' | 'edit' | 'advance'>) {
  const { pick, first, reason } = draft
  const options = first ? ['开盘更强', '落差过大', '维持原判'] : ['量价配合', '位置更好', '缺少确认']
  return (
    <section className="card cmp-decide">
      <div className="cmp-pick">
        <div className="row between">
          <h3>{first ? '开盘复选' : '收盘初选'}</h3>
          <small>最多选一只</small>
        </div>
        <div className="cmp-buttons" role="group" aria-label={first ? '开盘复选' : '收盘初选'}>
          {([0, 1, 2, 3] as const).map((n) => (
            <button key={n} aria-pressed={pick === n} onClick={() => edit({ pick: n })}>{labels[n]}</button>
          ))}
        </div>
      </div>
      <div className="cmp-reason">
        <div className="row">
          <h3>选择理由</h3>
          {options.map((v) => (
            <button key={v} aria-pressed={reason === v} onClick={() => edit({ reason: v })}>{v}</button>
          ))}
        </div>
        <input aria-label="选择理由" maxLength={160} value={reason}
          placeholder={first ? '选一项或写下开盘后的变化…' : '选一项或写下取舍依据…'}
          onChange={(e) => edit({ reason: e.target.value })} />
      </div>
      <div className="cmp-submit">
        <small>三只都不涨，全部放弃算命中</small>
        <button className="primary" disabled={pick == null || !reason.trim()} onClick={advance}>
          {first ? '锁定复选，看结果' : '锁定初选，看开盘'} <ArrowRight />
        </button>
      </div>
    </section>
  )
}

function Selection({ choice, name, rows }: { choice: Choice; name: string; rows?: Rows }) {
  const selected = rows?.[choice.pick]
  const hit = rows && isHit(rows, choice.pick)
  return (
    <div className="cmp-selection">
      <b>{name} · {labels[choice.pick]}</b>
      {selected && <span>第 {selected.rank} 名 · {signed(selected.cumulative[2])}</span>}
      {rows && <strong data-hit={hit}>{hit ? '命中' : '未命中'}</strong>}
      <span className="cmp-why">{choice.reason}</span>
    </div>
  )
}

function recap(rows: Rows) {
  const best = rows.flatMap((row, i) => row.rank === 1 ? [i] : [])
  const names = best.map(i => labels[i]).join('、')
  const top = rows[best[0]].cumulative[2]
  if (top < 0) return '三只都下跌，' + names + ' 跌幅最小（' + signed(top) + '）。只有全部放弃算命中。'
  if (top === 0) return '三只都没涨，' + names + ' 收平。只有全部放弃算命中。'
  return names + (best.length > 1 ? ' 并列第一' : ' 涨幅第一') + '，三日累计 ' + signed(top) + '。'
}

export function ComparePanel({ group, draft, result, history, edit, advance, next, skip }: PanelProps) {
  const first = result?.first ?? draft.first
  const step = result ? 2 : first ? 1 : 0
  const legacy = !!result && isLegacy(result)
  const rows = result && strengthRows(group)
  const tape = group.tapes[0]
  const market = step === 1 ? openingBackdrop(tape, N) : undefined
  return (
    <div className="compare-panel">
      <section className="card cmp-header">
        <div className="row between cmp-topic">
          <div className="row">
            <span>{group.theme}</span>
            <h2 aria-live="polite">{legacy ? '旧版练习回看' : result ? '三日强度排名' :
              first ? '次日开盘，你会改选吗？' : '未来 3 天，谁涨幅最大？'}</h2>
          </div>
          <ol className="row">
            {steps.map((name, i) => (
              <li key={name} aria-current={i === step ? 'step' : undefined}>
                <b>{i < step ? <Check size={13} /> : i + 1}</b>{name}
              </li>
            ))}
          </ol>
        </div>
        <div className="row between cmp-config">
          <span className="cmp-goal">{legacy ? '保留当时的选择和行情，不计入三日强度统计。'
            : rows ? recap(rows) : '初选和复选都按判断日收盘到第 3 个交易日收盘的累计涨跌幅排名。'}</span>
          {result ? <small>{judgmentDate(tape)} 至 {tape.bars[N + 2][0]}</small> : (
            <button className="plain" onClick={skip}><RefreshCw size={14} />换一组</button>
          )}
        </div>
        <div className="cmp-market">
          <small>判断日收盘</small>
          <MarketStrip tape={tape} index={N - 1} marketOnly />
        </div>
        {first && !result && (
          <div className="row between cmp-vote">
            <Selection choice={first} name="你的初选" />
            {market && <div className="opening-context">
              <span>次日开盘</span>
              <span>上证 <b className={changeClass(market.sh)}>{signed(market.sh)}</b></span>
              <span>深成 <b className={changeClass(market.sz)}>{signed(market.sz)}</b></span>
            </div>}
          </div>
        )}
      </section>
      <CompareChart key={group.id + '/' + step} group={group} first={first?.pick}
        opening={step === 1} rows={rows} legacy={legacy} pick={result?.second.pick ?? draft.pick} />
      {result ? (
        <section className={'card cmp-recap' + (history ? ' in-history' : '')}>
          <div>
            <Selection name="收盘初选" choice={result.first} rows={legacy ? undefined : rows} />
            <Selection name="开盘复选" choice={result.second} rows={legacy ? undefined : rows} />
          </div>
          {!history && <button className="primary" onClick={next}>下一组 <ArrowRight /></button>}
        </section>
      ) : <Decision draft={draft} edit={edit} advance={advance} />}
      <p className="cmp-note">
        三图共用刻度。市值取判断日收盘数据，相对量按判断日前 5 日均量计算。
        {result ? '累计涨跌幅以判断日收盘价为基准，不代表可成交收益。' : '点击图表锁定光标，方向键逐日对照。'}
      </p>
    </div>
  )
}

type Item = CompareEntry & { group: CompareGroup }
type RecordsProps = { items: Item[]; detail: (e: CompareEntry) => void; start: () => void }

function Empty({ start, archived = 0 }: Pick<RecordsProps, 'start'> & { archived?: number }) {
  return (
    <section className="empty card">
      <History size={34} />
      <h2>{archived ? '还没有三日强度记录' : '还没有审美训练记录'}</h2>
      <p>{archived ? archived + ' 条旧版练习保留在训练记录中，不计入三日强度统计。' :
        '完成一组同日对照后，可以回看初选、复选及放弃的候选。'}</p>
      <button className="primary" onClick={start}>开始审美训练 <ArrowRight /></button>
    </section>
  )
}

function Records({ items, detail }: Pick<RecordsProps, 'items' | 'detail'>) {
  const [limit, setLimit] = useState(20)
  return (
    <>
      {items.slice(0, limit).map((e) => {
        const { group, first, second } = e
        const rows = isLegacy(e) ? undefined : strengthRows(group)
        const chosen = rows?.[second.pick]
        const outcome = chosen ? '第 ' + chosen.rank + ' 名 · ' + signed(chosen.cumulative[2])
          : !rows ? '旧版练习' : isHit(rows, 3) ? '三只都没涨' : '最高 ' + signed(Math.max(...rows.map(r => r.cumulative[2])))
        return (
          <button className="cmp-record" key={e.id} onClick={() => detail(e)}>
            <span><b>{group.theme}</b><small>{judgmentDate(group.tapes[0])}</small></span>
            <span>{labels[first.pick]} → {labels[second.pick]}
              <small>{rows ? isHit(rows, second.pick) ? '复选命中' : '复选未命中' : '仅回看'}</small>
            </span>
            <span>{outcome}<small>{second.reason}</small></span>
            <span className="cmp-list-names">{group.tapes.map((t) => t.name).join(' · ')}<small>练习于 {e.day}</small></span>
            <ChevronRight size={15} />
          </button>
        )
      })}
      {!items.length && <p className="no-match">没有匹配的审美训练记录</p>}
      {items.length > limit && <button className="secondary more" onClick={() => setLimit(limit + 20)}>加载更多</button>}
    </>
  )
}

export function CompareHistory({ items, detail, start }: RecordsProps) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('全部')
  const terms = search.trim().toLowerCase().split(/\s+/)
  const rows = items.filter((item) => {
    const { first, second, group, day } = item
    if (filter === '旧版练习' && !isLegacy(item)) return false
    if (filter === '复选放弃' && second.pick !== 3) return false
    if (filter === '开盘改选' && first.pick === second.pick) return false
    const text = [day, group.theme, judgmentDate(group.tapes[0]), first.reason, second.reason,
      ...group.tapes.flatMap((t) => [t.name, t.symbol, t.legacySymbol])].join(' ').toLowerCase()
    return terms.every((t) => text.includes(t))
  })
  return (
    <>
      <div className="page-title row between"><h1>训练记录</h1><span className="muted">共 {items.length} 组审美训练</span></div>
      {!items.length ? <Empty start={start} /> : (
        <section className="card table-card cmp-history">
          <div className="row search-row">
            <label className="search">
              <Search size={18} />
              <input type="search" placeholder="搜索标的、日期、形态或理由" aria-label="搜索审美训练记录"
                value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <div className="filters row">
              {['全部', '开盘改选', '复选放弃', ...(items.some(isLegacy) ? ['旧版练习'] : [])].map((f) => (
                <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>
              ))}
            </div>
          </div>
          <Records items={rows} detail={detail} />
        </section>
      )}
    </>
  )
}

export function CompareGrowth({ items, detail, start }: RecordsProps) {
  const [firstOnly, setFirst] = useState(true)
  const current = items.filter(e => !isLegacy(e))
  const archived = items.length - current.length
  const first = new Map(current.map((e) => [e.groupId, e.id]))
  const rows = (firstOnly ? current.filter((e) => first.get(e.groupId) === e.id) : current).map((item) => {
    const results = strengthRows(item.group)
    return { item, first: isHit(results, item.first.pick), second: isHit(results, item.second.pick) }
  })
  const changes = rows.filter(({ item }) => item.first.pick !== item.second.pick)
  const skipped = rows.filter(({ item }) => item.second.pick === 3)
  const improved = changes.filter(r => !r.first && r.second).length
  const worse = changes.filter(r => r.first && !r.second).length
  return (
    <>
      <div className="page-title row between">
        <h1>成长分析</h1>
        {!!current.length && <div className="filters row">
          <button aria-pressed={firstOnly} onClick={() => setFirst(true)}>只看首答</button>
          <button aria-pressed={!firstOnly} onClick={() => setFirst(false)}>全部对照</button>
        </div>}
      </div>
      {!current.length ? <Empty start={start} archived={archived} /> : (
        <>
          <div className="stat-grid">
            <section className="card stat">
              <span>已练题组</span><strong>{first.size}</strong><small>本次统计 {rows.length} 组</small>
            </section>
            {(['first', 'second'] as const).map((p) => {
              const count = rows.filter(r => r[p]).length
              return (
                <section className="card stat" key={p}>
                  <span>{p === 'first' ? '初选' : '复选'}命中率</span>
                  <strong>{Math.round(count / rows.length * 100)}%</strong>
                  <small>命中 {count} / {rows.length} 次</small>
                </section>
              )
            })}
            <section className="card stat">
              <span>复选全部放弃</span><strong>{skipped.length}</strong>
              <small>其中 {skipped.filter(r => r.second).length} 组全部未涨</small>
            </section>
          </div>
          <section className="card table-card cmp-history">
            <h2>开盘改选回看</h2>
            <p>改选 {changes.length} 次，其中改对 {improved} 次，改错 {worse} 次。</p>
            <p>初选和复选都看判断日收盘至第 3 个交易日收盘的累计涨跌幅。选中涨幅第一算命中，并列均可。三只都不涨时，只有全部放弃算命中。</p>
            {!!archived && <p>另有 {archived} 条旧版练习，仅供回看。</p>}
            {changes.length ? <Records items={changes.map((r) => r.item)} detail={detail} /> : <p>还没有改变选择的记录。</p>}
          </section>
        </>
      )}
    </>
  )
}
