import { Fragment, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeft,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  CircleHelp,
  Crosshair,
  History,
  Lightbulb,
  Moon,
  Settings as Gear,
  Shuffle,
  Sparkles,
  Sun,
} from 'lucide-react'
import { Chart } from './Chart.tsx'
import { Question, Result } from './Practice.tsx'
import { Fire } from './Mascot.tsx'
import { AISettings, Help, Settings } from './Settings.tsx'
import { Growth, HistoryPage } from './Records.tsx'
import { Menu } from './ui.tsx'
import {
  initial,
  dayId,
  draw,
  emptyDraft,
  groups,
  modeNames,
  pendingReviews,
  score,
  restorePreferences,
  streak,
  type Scored,
} from './engine.ts'
import type { Draft, Entry, Mode, Preferences, Profile, Tape } from './types'
import type { Connection } from './ai.ts'
import rawBank from './data/cases.json'
import icon from './icon.svg'
import './style.css'

const bank = rawBank as unknown as Tape[]
const lookup = new Map(bank.map((t) => [t.id, t]))
const store = 'blind-tape.v1'
const tabs = [
  ['盘感训练', Crosshair],
  ['训练记录', History],
  ['成长分析', ChartNoAxesCombined],
] as const
const modes = Object.keys(modeNames) as Mode[]
const tips = [
  '移动光标查看任意一天的量价与指标。点击锁定，用 ← → 逐日对照，Esc 回到最新。',
  '对照标的和大盘的成交量，判断放量是否只发生在这张图里。',
  '把盘中突破和收盘站稳分开看，留意上影线与成交量的配合。',
  '判断前先标出前高和前低，再看收盘价在区间里的位置。',
]
let storageUnavailable = false
function load(): Profile {
  const fresh = initial(bank[0].id)
  try {
    const str = localStorage.getItem(store)
    if (!str) return fresh
    const v = JSON.parse(str) as Profile
    if (!Array.isArray(v.entries) || !Array.isArray(v.stars) || !v.training || !v.prefs) throw Error()
    v.prefs = restorePreferences(v.prefs)
    if (!lookup.has(v.training.id)) v.training = fresh.training
    return v
  } catch {
    storageUnavailable = true
    return fresh
  }
}

function App() {
  const [profile, save] = useState(load)
  const [page, tab] = useState(0)
  const [detail, select] = useState<string>()
  const [dialog, show] = useState<'ai' | 'settings' | 'help'>()
  const [ai, configure] = useState<Connection | null>(null)
  const [storageErr, report] = useState(storageUnavailable)
  const [date, updateDate] = useState(dayId())
  const [message, notify] = useState('')
  const { entries, stars, prefs, training } = profile
  const scores = useMemo(() => score(entries, lookup), [entries])
  const pools = useMemo(() => groups(bank, scores, stars), [scores, stars])
  const today = entries.filter((e) => e.day === date).length
  const result = scores.find((e) => e.id === (detail || training.resultId))
  const current = result?.tape ?? lookup.get(training.id)!
  const goal = prefs.goal
  const horizon = training.retryPeriod ?? prefs.horizon
  useEffect(() => {
    if (storageUnavailable) return
    try {
      localStorage.setItem(store, JSON.stringify(profile))
      report(false)
    } catch {
      report(true)
    }
  }, [profile])
  useEffect(() => {
    document.documentElement.dataset.theme = prefs.dark ? 'dark' : 'light'
  }, [prefs.dark])
  useEffect(() => {
    const timer = setInterval(() => updateDate(dayId()), 30000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => notify(''), 2800)
    return () => clearTimeout(timer)
  }, [message])
  const go = (n: number, id?: string) => {
    tab(n)
    select(id)
    window.scrollTo(0, 0)
  }
  const adjust = (v: Partial<Preferences>) =>
    save((p) => ({
      ...p,
      prefs: { ...p.prefs, ...v },
      training: v.horizon ? { ...p.training, retryPeriod: undefined } : p.training,
    }))
  const edit = (v: Partial<Draft>) =>
    save((p) => ({ ...p, training: { ...p.training, draft: { ...p.training.draft, ...v } } }))
  const revise = (id: string, v: Partial<Pick<Entry, 'reflection' | 'ai'>>) =>
    save((p) => ({ ...p, entries: p.entries.map((e) => (e.id === id ? { ...e, ...v } : e)) }))
  const toggle = (id: string) =>
    save((p) => ({ ...p, stars: p.stars.includes(id) ? p.stars.filter((k) => k !== id) : [id, ...p.stars] }))
  const close = () => show(undefined)
  const next = (mode = training.mode) => {
    let target = draw(pools[mode], mode, profile)
    if (!target) {
      notify('当前练习已完成，切换至随机练习')
      target = draw(bank, 'all', profile)!
    }
    if (!result && target.id === training.id && mode === training.mode) return notify('该模式下只有这一题')
    const retryPeriod = target.mode === 'wrong' ? pendingReviews(scores).get(target.id)?.horizon : undefined
    save({ ...profile, training: { ...target, retryPeriod } })
    go(0)
  }
  const submit = () => {
    const d = training.draft
    if (!d.direction || (!d.tags.length && !d.note.trim()) || training.resultId) return
    const entry: Entry = {
      ...d,
      id: crypto.randomUUID(),
      caseId: training.id,
      direction: d.direction,
      note: d.note.trim(),
      horizon,
      created: Date.now(),
      day: dayId(),
    }
    save({
      ...profile,
      entries: [entry, ...entries],
      training: { ...training, resultId: entry.id, draft: emptyDraft() },
    })
    updateDate(entry.day)
    if (today + 1 === goal) notify('今日目标达成！可以继续练习或回看记录。')
    window.scrollTo(0, 0)
  }
  const retry = (e: Scored) => {
    save({
      ...profile,
      training: { mode: 'all', seen: [e.caseId], id: e.caseId, draft: emptyDraft(), retryPeriod: e.horizon },
    })
    go(0)
  }
  return (
    <>
      <header className="top">
        <div className="frame row">
          <button className="brand" onClick={() => go(0)}>
            <img src={icon} alt="" />
            BlindTape
          </button>
          <nav className="row">
            {tabs.map(([name, Icon], i) => (
              <button key={name} aria-current={i === page ? 'page' : undefined} onClick={() => go(i)}>
                <Icon />
                {name}
              </button>
            ))}
          </nav>
          <div className="row utilities">
            <button className="ai-settings" onClick={() => show('ai')} aria-label="AI 设置">
              <Sparkles size={17} />
              <span>{ai ? 'AI 已配置' : 'AI 设置'}</span>
            </button>
            <i className="vline" />
            <button
              className="icon"
              aria-label={prefs.dark ? '切换浅色' : '切换深色'}
              onClick={() => adjust({ dark: !prefs.dark })}
            >
              {prefs.dark ? <Sun /> : <Moon />}
            </button>
            <button className="icon" aria-label="训练设置" onClick={() => show('settings')}>
              <Gear />
            </button>
          </div>
        </div>
      </header>
      <main className="frame">
        {storageErr && (
          <div className="storage-error" role="alert">
            本地存储暂不可用。当前更改可能在关闭后丢失。
          </div>
        )}
        {(page === 0 || detail) && (
          <>
            {detail ? (
              <div className="page-title row">
                <button className="plain" onClick={() => go(1)}>
                  <ArrowLeft size={19} />
                  训练记录
                </button>
                <i className="vline" />
                <h1>判断复盘</h1>
              </div>
            ) : (
              <div className="page-title training-title row between">
                <div className="row heading">
                  <h1>今日训练</h1>
                  <button className="daily" aria-label="设置每日目标" onClick={() => show('settings')}>
                    <span className="progress">
                      <i style={{ width: Math.min(100, (today / goal) * 100) + '%' }} />
                    </span>
                    <span>
                      <b>{today}</b> / {goal}
                    </span>
                  </button>
                </div>
                <div className="row practice-tools">
                  <span className="row flame">
                    <Fire />
                    连续训练 <b>{streak(entries)}</b> 天
                  </span>
                  <i className="vline" />
                  <Menu
                    className="mode-button"
                    label="切换练习模式"
                    button={
                      <>
                        <Shuffle size={17} />
                        {modeNames[training.mode]}
                        <ChevronDown size={15} />
                      </>
                    }
                  >
                    {(dismiss) => (
                      <>
                        <strong>训练模式</strong>
                        {modes.map((k) => (
                          <Fragment key={k}>
                            {k === 'main' && <strong className="mode-subhead">板块专项</strong>}
                            <button
                              disabled={!pools[k].length}
                              onClick={() => {
                                dismiss()
                                if (k !== training.mode) next(k)
                              }}
                            >
                              {modeNames[k]}
                              <small>{pools[k].length} 题</small>
                              {k === training.mode && <Check size={15} />}
                            </button>
                          </Fragment>
                        ))}
                      </>
                    )}
                  </Menu>
                </div>
              </div>
            )}
            <div className={'workspace' + (result ? ' showing-result' : '')}>
              <Chart
                tape={current}
                reveal={result?.horizon || 0}
                prefs={prefs}
                setPrefs={adjust}
                starred={stars.includes(current.id)}
                star={() => toggle(current.id)}
                skip={result ? undefined : () => next()}
              />
              {result ? (
                <Result
                  key={result.id}
                  entry={result}
                  history={!!detail}
                  ai={ai}
                  settings={() => show('ai')}
                  updateEntry={revise}
                  onNext={() => (detail ? retry(result) : next())}
                />
              ) : (
                <Question
                  key={current.id}
                  draft={training.draft}
                  edit={edit}
                  horizon={horizon}
                  period={(horizon) => adjust({ horizon })}
                  submit={submit}
                />
              )}
            </div>
            <div className="row between training-foot">
              <div className="row">
                <Lightbulb size={17} />
                <span>
                  {result
                    ? '图中高亮区域为判断日之后的真实走势。复盘笔记会自动保存在本机。'
                    : tips[entries.length % tips.length]}
                </span>
              </div>
              <button className="plain" onClick={() => show('help')}>
                <CircleHelp size={16} />
                训练说明
              </button>
            </div>
          </>
        )}
        <HistoryPage
          active={page === 1 && !detail}
          items={scores}
          stars={stars}
          start={() => go(0)}
          detail={(e) => go(1, e.id)}
          toggle={toggle}
        />
        {page === 2 && (
          <Growth
            detail={(e) => go(1, e.id)}
            items={scores}
            bankSize={bank.length}
            errors={pools.wrong.length}
            start={() => go(0)}
            redo={() => next('wrong')}
          />
        )}
      </main>
      {dialog === 'ai' && (
        <AISettings
          ai={ai}
          close={close}
          save={(v) => {
            configure(v)
            close()
            notify(v ? '设置已应用，提交判断后可使用 AI 复盘。' : '已断开 AI 服务')
          }}
        />
      )}
      {dialog === 'settings' && <Settings prefs={prefs} apply={adjust} close={close} />}
      {dialog === 'help' && (
        <Help count={bank.length} stocks={pools.stock.length} indices={pools.index.length} close={close} />
      )}
      {message && (
        <div role="status" className="toast">
          {message}
        </div>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
