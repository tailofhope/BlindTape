import { Fragment, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeft,
  CalendarRange,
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
import type { Drawing } from './drawings'
import { Question, Result } from './Practice.tsx'
import { Fire } from './Mascot.tsx'
import { AISettings, Help, Settings } from './Settings.tsx'
import { Growth, HistoryPage } from './Records.tsx'
import { WalkGrowth, WalkHistory } from './WalkRecords.tsx'
import { WalkPanel, WalkResult } from './WalkPanel.tsx'
import {
  decisionFrom, planLevels, simulate, startWalk, validWalkDraft, walkRows,
  type WalkDraft, type WalkEntry, type WalkRow,
} from './walk.ts'
import { Menu, Modal } from './ui.tsx'
import {
  initial,
  changeRange,
  dayId,
  drawTraining,
  emptyDraft,
  groups,
  inProgress,
  inDateRange,
  modeNames,
  pendingReviews,
  score,
  restorePreferences,
  streak,
  type Scored,
} from './engine.ts'
import type { Draft, Entry, Mode, Prediction, Preferences, Profile, Tape, Training } from './types'
import type { Connection } from './ai.ts'
import { loadSkills } from './skills.ts'
import rawBank from './data/cases.json'
import icon from './icon.svg'
import './style.css'
import './walk.css'

const bank = rawBank as unknown as Tape[]
const lookup = new Map(bank.map((t) => [t.id, t]))
const stockCount = bank.filter((t) => t.kind === 'stock').length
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
let resetRange = false
let resetWalk = false
function load(): Profile {
  const fresh = initial(bank[0].id)
  try {
    const str = localStorage.getItem(store)
    if (!str) return fresh
    const v = JSON.parse(str) as Profile
    if (!Array.isArray(v.entries) || !Array.isArray(v.stars) || !v.training || !v.prefs) throw Error()
    const restored = restorePreferences(v.prefs, bank)
    resetRange = !!v.prefs.dateRange && !restored.dateRange
    v.prefs = restored
    if (!Array.isArray(v.walks)) v.walks = []
    // Keep an existing answer, retry or unfinished prediction on its original screen.
    v.prefs.practice ??= v.training.resultId || v.training.mode === 'wrong' || v.training.retryPeriod || inProgress(v.training)
      ? 'predict' : 'walk'
    if (v.prefs.walkLength !== 10) v.prefs.walkLength = 5
    if (v.paused && !lookup.has(v.paused.id)) delete v.paused
    if (!lookup.has(v.training.id)) {
      v.training = initial(bank.find((t) => inDateRange(t, restored.dateRange))!.id).training
    }
    for (const session of [v.training, v.paused]) {
      if (!session) continue
      const tape = lookup.get(session.id)!
      if (session.walk && !validWalkDraft(tape, session.walk)) {
        delete session.walk
        resetWalk = true
      }
      const isWalk = (session === v.training) === (v.prefs.practice === 'walk')
      if (session.resultId && isWalk) {
        const saved = v.walks.find((e) => e?.id === session.resultId && e.caseId === session.id)
        if (!saved || !walkRows([saved], lookup).length) {
          delete session.resultId
          resetWalk = true
        }
      }
    }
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
  const [replacement, replace] = useState<{ training: Training; switchToWalk?: boolean }>()
  const [dialog, show] = useState<'ai' | 'skills' | 'settings' | 'help'>()
  const [ai, configure] = useState<Connection | null>(null)
  const [library, setLibrary] = useState(loadSkills)
  const [opponent, chooseOpponent] = useState('off')
  const [storageErr, report] = useState(storageUnavailable)
  const [date, updateDate] = useState(dayId())
  const [message, notify] = useState(resetWalk ? '未能恢复上次推演，已回到起始日。' :
    resetRange ? '已保存的时间范围不可用，已恢复全部时间。' : '')
  const [focus, focusDay] = useState<{day: number}>()
  const { entries, stars, prefs, training } = profile
  const walking = prefs.practice === 'walk'
  const walks = useMemo(() => walkRows(profile.walks ?? [], lookup), [profile.walks])
  const scores = useMemo(() => score(entries, lookup), [entries])
  const range = prefs.dateRange
  const pools = useMemo(() => groups(bank, scores, stars, range, walks), [scores, stars, range, walks])
  const year = range?.start.slice(0, 4)
  const rangeText = !range
    ? '全部时间'
    : range.start === year + '-01-01' && range.end === year + '-12-31'
      ? year + ' 年'
      : '自定义时间'
  const completed = [...entries, ...walks]
  const today = completed.filter((e) => e.day === date).length
  const selectedId = detail || training.resultId
  const predicted = !walking ? scores.find((e) => e.id === selectedId) : undefined
  const walked = walking ? walks.find((e) => e.id === selectedId) : undefined
  const result = predicted ?? walked
  const current = result?.tape ?? lookup.get(training.id)!
  const draft = training.walk ?? startWalk(prefs.walkLength)
  const walk = walked?.summary ?? simulate(current, draft.decisions)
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
    focusDay(undefined)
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
  const applySettings = (v: Partial<Preferences>) => {
    if (!Object.hasOwn(v, 'dateRange')) return adjust(v)
    const updated = changeRange(profile, v.dateRange, bank, scores)
    if (updated === profile) return notify('该时间范围不可用，保留原设置。')
    if (training.resultId || inProgress(training)) notify('新范围从下一题生效。')
    else if (updated.training.mode !== training.mode) notify('范围内没有此模式的题目，已切换至随机练习。')
    save({
      ...updated,
      prefs: { ...updated.prefs, ...v },
      training: v.horizon && updated.training.id === training.id
        ? { ...updated.training, retryPeriod: undefined }
        : updated.training,
    })
  }
  const edit = (v: Partial<Draft>) =>
    save((p) => ({ ...p, training: { ...p.training, draft: { ...p.training.draft, ...v } } }))
  const revise = (id: string, v: Partial<Pick<Entry, 'reflection' | 'ai'>>) =>
    save((p) => ({ ...p, entries: p.entries.map((e) => (e.id === id ? { ...e, ...v } : e)) }))
  const toggle = (id: string) =>
    save((p) => ({ ...p, stars: p.stars.includes(id) ? p.stars.filter((k) => k !== id) : [id, ...p.stars] }))
  // A sketch belongs to a single attempt, even when replaying the same tape.
  const sketch = (drawings: Drawing[]) => save((p) => {
    if (walked) return { ...p, walks: p.walks?.map((e) => e.id === walked.id ? { ...e, drawings } : e) }
    if (predicted) return { ...p, entries: p.entries.map((e) => e.id === predicted.id ? { ...e, drawings } : e) }
    return { ...p, training: { ...p.training, drawings } }
  })
  const close = () => show(undefined)
  const switchPractice = () => {
    focusDay(undefined)
    const paused = profile.paused
    const resume = paused && (paused.resultId || inProgress(paused) ||
      (inDateRange(lookup.get(paused.id)!, range) && paused.id !== training.id))
    const target = resume ? paused : !training.resultId && !inProgress(training) && training.mode !== 'wrong'
      ? { ...training, walk: undefined, retryPeriod: undefined }
      : drawTraining(pools, training.mode === 'wrong' ? 'all' : training.mode, profile, scores)!
    save({ ...profile, prefs: { ...prefs, practice: walking ? 'predict' : 'walk' }, paused: training, training: target })
  }
  const practiceSwitch = (
    <div className="practice-switch" role="group" aria-label="训练方式">
      <button aria-pressed={walking} onClick={() => !walking && switchPractice()}>逐日推演</button>
      <button aria-pressed={!walking} onClick={() => walking && switchPractice()}>方向预测</button>
    </div>
  )
  const openTraining = (target: Training, switchToWalk = false, confirmed = false) => {
    const previous = switchToWalk ? profile.paused : training
    if (!confirmed && previous && inProgress(previous) && !previous.resultId && (walking || switchToWalk)) {
      replace({ training: target, switchToWalk })
      return
    }
    replace(undefined)
    save({
      ...profile, training: target,
      ...(switchToWalk && { paused: training, prefs: { ...prefs, practice: 'walk' } }),
    })
    go(0)
  }
  const next = (mode = training.mode) => {
    const target = drawTraining(pools, mode, profile, scores)
    if (!target) return notify('当前时间范围没有题目，请调整训练设置。')
    if (target.mode !== mode) notify('该模式暂无可练题目，已切换至范围内的随机练习。')
    if (!result && target.id === training.id && target.mode === training.mode) {
      go(0)
      if (mode === target.mode) notify('当前范围和模式下只有这一题')
      return
    }
    openTraining(target)
  }
  const editWalk = (patch: Partial<WalkDraft>) => save((p) => ({
    ...p,
    prefs: patch.total ? { ...p.prefs, walkLength: patch.total } : p.prefs,
    training: { ...p.training, walk: { ...draft, ...patch } },
  }))
  const advance = () => {
    const decision = decisionFrom(draft, walk)
    if (!decision || !walking || training.resultId || detail) return
    focusDay(undefined)
    const decisions = [...draft.decisions, decision]
    if (decisions.length < draft.total) {
      editWalk({ ...startWalk(draft.total), decisions, action: undefined })
    } else {
      const entry: WalkEntry = {
        id: crypto.randomUUID(), caseId: current.id, day: dayId(), created: Date.now(), decisions, total: draft.total,
        drawings: training.drawings,
      }
      save((p) => p.training !== training ? p : {
        ...p, walks: [entry, ...(p.walks ?? [])], training: { ...training, walk: undefined, drawings: undefined, resultId: entry.id },
      })
      updateDate(entry.day)
      if (today + 1 === goal) notify('今日目标达成！可以继续练习或回看记录。')
    }
    window.scrollTo(0, 0)
  }
  const replay = (e: Scored | WalkRow) => openTraining({
    mode: 'all', id: e.caseId, draft: emptyDraft(), seen: [e.caseId],
    walk: startWalk('total' in e ? e.total : e.horizon === 10 ? 10 : 5),
  }, !walking)
  const submit = (prediction?: Prediction) => {
    const d = training.draft
    if (!d.direction || (!d.tags.length && !d.note.trim()) || training.resultId) return
    const entry: Entry = {
      ...d,
      drawings: training.drawings,
      id: crypto.randomUUID(),
      caseId: training.id,
      direction: d.direction,
      note: d.note.trim(),
      prediction,
      horizon,
      created: Date.now(),
      day: dayId(),
    }
    // Another entry's optional review may have completed while the prediction was pending.
    save((p) => {
      if (p.prefs.practice === 'walk' || p.training.id !== entry.caseId || p.training.resultId) return p
      return {
        ...p,
        entries: [entry, ...p.entries],
        training: { ...p.training, resultId: entry.id, draft: emptyDraft(), drawings: undefined },
      }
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
  const walkRecords = {
    items: walks, stars, toggle, detail: (e: WalkRow) => go(page, e.id), start: () => go(0),
  }
  const growthReview = { today: date, ai, settings: () => show('ai') }
  const locate = (day: number) => {
    focusDay({ day })
    if (window.matchMedia('(max-width:855px)').matches) document.querySelector('.chart-card')?.scrollIntoView()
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
                <button className="plain" onClick={() => go(page)}>
                  <ArrowLeft size={19} />
                  {page === 2 ? '成长分析' : '训练记录'}
                </button>
                <i className="vline" />
                <h1>{walking ? '推演复盘' : '判断复盘'}</h1>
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
                {practiceSwitch}
                <div className="row practice-tools">
                  <span className="row flame">
                    <Fire />
                    连续训练 <b>{streak(completed)}</b> 天
                  </span>
                  <i className="vline" />
                  <button
                    className="range-trigger plain"
                    aria-label="题库时间范围"
                    aria-pressed={!!range}
                    title={range ? (range.start || '最早') + ' 至 ' + (range.end || '最近') : '题库时间范围'}
                    onClick={() => show('settings')}
                  >
                    <CalendarRange size={16} />
                    <span>{rangeText}</span>
                  </button>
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
                        {modes.filter((k) => !walking || k !== 'wrong').map((k) => (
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
                key={'chart:' + (result?.id ?? [prefs.practice, training.mode, current.id].join(':'))}
                drawings={(result ?? training).drawings}
                sketch={sketch}
                tape={current}
                reveal={walking ? walk.steps.length : predicted?.horizon || 0}
                walk={walking ? {
                  total: walked?.total ?? draft.total, complete: !!walked,
                  focus, levels: walked ? undefined : planLevels(walk, draft.decisions),
                  marks: walk.trades.map((t) => ({ day: t.day, action: t.action === 'buy' ? 'buy' : 'sell' })),
                } : undefined}
                prefs={prefs}
                setPrefs={adjust}
                starred={stars.includes(current.id)}
                star={() => toggle(current.id)}
                skip={result ? undefined : () => next()}
              />
              {walked ? (
                <WalkResult
                  key={walked.id}
                  row={walked}
                  locate={locate}
                  history={!!detail}
                  onNext={() => detail ? replay(walked) : next()}
                  reflect={(reflection) => save((p) => ({
                    ...p, walks: p.walks?.map((e) => e.id === walked.id ? { ...e, reflection } : e),
                  }))}
                />
              ) : walking ? (
                <WalkPanel
                  key={current.id + draft.decisions.length}
                  tape={current}
                  draft={draft}
                  summary={walk}
                  locate={locate}
                  edit={editWalk}
                  advance={advance}
                />
              ) : predicted ? (
                <Result
                  key={predicted.id}
                  entry={predicted}
                  scores={scores}
                  history={!!detail}
                  ai={ai}
                  settings={() => show('ai')}
                  updateEntry={revise}
                  onNext={() => (detail ? retry(predicted) : next())}
                  onReplay={() => replay(predicted)}
                />
              ) : (
                <Question
                  key={current.id}
                  tape={current}
                  ai={ai}
                  skills={library.skills}
                  settings={show}
                  opponent={opponent}
                  chooseOpponent={chooseOpponent}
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
                  {!detail && result && !inDateRange(current, range)
                    ? '保留本题，下一题将按所选时间范围抽取。'
                    : walking
                      ? '收盘决策，次日开盘模拟执行。价格已折算，未计费用与滑点。'
                    : result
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
        {page !== 0 && !detail && <div className="records-switch">{practiceSwitch}</div>}
        {walking && page === 1 && <WalkHistory {...walkRecords} active={!detail} />}
        {walking && page === 2 && <WalkGrowth {...walkRecords} active={!detail} review={growthReview} />}
        <HistoryPage
          active={!walking && page === 1 && !detail}
          items={scores}
          stars={stars}
          start={() => go(0)}
          detail={(e) => go(1, e.id)}
          toggle={toggle}
        />
        {!walking && page === 2 && !detail && (
          <Growth
            review={growthReview}
            detail={(e) => go(1, e.id)}
            items={scores}
            bankSize={bank.length}
            errors={pendingReviews(scores).size}
            start={() => go(0)}
            redo={() => next('wrong')}
          />
        )}
      </main>
      {replacement && (
        <Modal label="结束当前推演？" onClose={() => replace(undefined)}>
          <p>这轮推演还没完成。换题会放弃本轮的决定、画线和笔记，不计入训练记录。</p>
          <div className="row">
            <button className="secondary" onClick={() => replace(undefined)}>取消</button>
            <button className="primary" onClick={() => openTraining(replacement.training, replacement.switchToWalk, true)}>
              放弃并换题
            </button>
          </div>
        </Modal>
      )}
      {(dialog === 'ai' || dialog === 'skills') && (
        <AISettings
          ai={ai}
          openLibrary={dialog === 'skills'}
          entries={entries}
          skills={library.skills}
          storageError={library.error}
          onChange={(skills) => {
            setLibrary({ skills })
            if (opponent !== 'base' && !skills.some((s) => s.id === opponent)) chooseOpponent('off')
          }}
          close={close}
          save={(v) => {
            if (ai?.provider !== v?.provider || ai?.model !== v?.model) chooseOpponent('off')
            configure(v)
            close()
            notify(v ? (page === 2 ? '设置已应用，可生成复盘报告。' : '设置已应用，可在答题区选择 AI。') : '已断开 AI 服务')
          }}
        />
      )}
      {dialog === 'settings' && (
        <Settings bank={bank} prefs={prefs} training={training} apply={applySettings} close={close} />
      )}
      {dialog === 'help' && (
        <Help count={bank.length} stocks={stockCount} indices={bank.length - stockCount} close={close} />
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
