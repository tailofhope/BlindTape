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
import { DayPlan, WalkPanel, WalkResult } from './WalkPanel.tsx'
import { formingBar, replayPriceUnit } from './liveQuote.ts'
import { LivePanel } from './LivePanel.tsx'
import { closingTick, replayInterval, type Playback } from './intraday.ts'
import { FeedbackPanel } from './FeedbackPanel.tsx'
import {
  bearishWalk, decisionFrom, isExpectation, liveReading, openingReading, planLevels, restoreFeedbackDraft,
  simulate, skipDay, startWalk, validWalkDraft, walkLengths, walkRows,
  type WalkDraft, type WalkEntry, type WalkRow,
} from './walk.ts'
import { Menu, Modal } from './ui.tsx'
import { CompareGrowth, CompareHistory, ComparePanel } from './Compare.tsx'
import {
  byGroup, compareModes, comparePool, drawComparison, hasSelection, lockChoice, validComparison, validSession,
  type CompareEntry, type CompareSession,
} from './compare.ts'
import { drillKeys, drills, drillPools, drawDrill, hasFullReplay, similarCase, type Drill } from './drills.ts'
import {
  N,
  initial,
  changeRange,
  dayId,
  drawTraining,
  emptyDraft,
  groups,
  inProgress,
  inDateRange,
  validRange,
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
import rawReplays from './data/replays.json'
import icon from './icon.svg'
import './style.css'
import './walk.css'
import './modes.css'

const bank = rawBank as unknown as Tape[]
const replays = rawReplays as unknown as Tape[]
const walkBank = [...bank.filter(hasFullReplay), ...replays]
const lookup = new Map([...bank, ...replays].map((t) => [t.id, t]))
const stockCount = bank.filter((t) => t.kind === 'stock').length
const store = 'blind-tape.v1'
const tabs = [
  ['盘感训练', Crosshair],
  ['训练记录', History],
  ['成长分析', ChartNoAxesCombined],
] as const
const modes = Object.keys(modeNames) as Mode[]
const practiceNames = { walk: '逐日推演', compare: '审美训练', predict: '方向预测' }
const practices = Object.keys(practiceNames) as (keyof typeof practiceNames)[]
const preferredComparison = (p: Profile) =>
  drawComparison('放量突破', p.prefs.comparisonRange, p.comparisons ?? []) ??
  drawComparison(compareModes[0], p.prefs.comparisonRange, p.comparisons ?? [])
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
  fresh.sessions = { predict: fresh.training }
  fresh.training = initial(walkBank[0].id).training
  try {
    const str = localStorage.getItem(store)
    if (!str) return fresh
    const v = JSON.parse(str) as Profile
    if (!Array.isArray(v.entries) || !Array.isArray(v.stars) || !v.training || !v.prefs) throw Error()
    const restored = restorePreferences(v.prefs, bank)
    resetRange = !!v.prefs.dateRange && !restored.dateRange
    if (restored.walkRange && (!validRange(restored.walkRange) ||
      !walkBank.some(t => inDateRange(t, restored.walkRange)))) {
      delete restored.walkRange
      resetRange = true
    }
    if (restored.comparisonRange && (!validRange(restored.comparisonRange) ||
      !comparePool(compareModes[0], restored.comparisonRange).length)) {
      delete restored.comparisonRange
      resetRange = true
    }
    v.prefs = restored
    if (!Array.isArray(v.walks)) v.walks = []
    // Keep an existing answer, retry or unfinished prediction on its original screen.
    v.prefs.practice ??= v.training.resultId || v.training.mode === 'wrong' || v.training.retryPeriod || inProgress(v.training)
      ? 'predict' : 'walk'
    if (!v.prefs.walkLength || !walkLengths.includes(v.prefs.walkLength)) v.prefs.walkLength = 5
    v.comparisons = Array.isArray(v.comparisons) ? v.comparisons.filter(validComparison) : []
    if (v.compare && !validSession(v.compare, v.comparisons)) delete v.compare
    if (v.compareActive && !v.compare) v.compare = preferredComparison(v)
    if (!Array.isArray(v.revealed)) v.revealed = []
    if (v.compare?.draft.first && !v.revealed.includes(v.compare.draft.groupId)) v.revealed.push(v.compare.draft.groupId)
    // Migrate the original two-way pause slot. Each mode now keeps its own unfinished session.
    const active = v.prefs.practice
    v.sessions ??= {}
    if (v.paused) {
      v.sessions[active === 'walk' ? 'predict' : 'walk'] = v.paused
      delete v.paused
    }
    delete v.sessions[active]
    if (!lookup.has(v.training.id)) {
      const first = active === 'predict' ? bank.find(t => inDateRange(t, restored.dateRange))
        : walkBank.find(t => inDateRange(t, restored.walkRange))
      v.training = initial(first!.id).training
    }
    for (const practice of ['walk','predict','expect'] as const) {
      const session = practice === active ? v.training : v.sessions[practice]
      if (!session) continue
      if (!lookup.has(session.id)) {
        delete v.sessions[practice]
        continue
      }
      if (session.drill === 'minute') {
        delete session.drill
        session.mode = 'all'
      }
      const tape = lookup.get(session.id)!
      if (session.walk && (!validWalkDraft(tape, session.walk) || practice === 'predict')) {
        delete session.walk
        resetWalk = true
      }
      // Existing completed decisions keep their size. New orders use a single click.
      if (session.walk && !session.walk.locked) delete session.walk.size
      if (session.walk && (practice === 'expect' || session.walk.locked || session.walk.expected !== undefined || isExpectation(session.walk))) {
        session.walk = restoreFeedbackDraft(session.walk)
      }
      if ((session.walk?.decisions.length || session.walk?.observing || session.walk?.live) && !v.revealed.includes(session.id)) v.revealed.push(session.id)
      if (session.resultId && practice !== 'predict') {
        const saved = v.walks.find((e) => e?.id === session.resultId && e.caseId === session.id)
        if (!saved || !walkRows([saved], lookup).length) {
          delete session.resultId
          resetWalk = true
        }
      }
    }
    // Merge the former opening exercise into the daily walk. When both had
    // unfinished work, resume the active one first and keep the other for later.
    const previous = active === 'expect' ? v.sessions.walk : v.sessions.expect
    delete v.sessions.expect
    if (active === 'expect') {
      v.prefs.practice = 'walk'
      delete v.sessions.walk
    }
    if (previous && !previous.resultId && inProgress(previous)) {
      const current = active === 'predict' ? v.sessions.walk : v.training
      if (current && !current.resultId && inProgress(current)) v.pendingWalk = previous
      else if (active === 'predict') v.sessions.walk = previous
      else v.training = previous
    }
    if (v.pendingWalk) {
      const tape = lookup.get(v.pendingWalk.id)
      if (!tape || (v.pendingWalk.walk && !validWalkDraft(tape, v.pendingWalk.walk))) delete v.pendingWalk
    }
    // Keep intentional replays and daily-only drafts, but update idle legacy landing pages.
    const pending = v.prefs.practice === 'walk' ? v.training : v.sessions.walk
    if (pending && !pending.resultId && !pending.walk && !inProgress(pending) && !hasFullReplay(lookup.get(pending.id)!)) {
      const available = walkBank.filter(t => inDateRange(t, restored.walkRange))
      const replacement = drawTraining(groups(available, [], v.stars, undefined, v.walks, v.revealed), 'all', v, [])!
      if (v.prefs.practice === 'walk') v.training = replacement
      else v.sessions.walk = replacement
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
  const [compareReplacement, replaceCompare] = useState<CompareSession>()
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
  const practice = prefs.practice ?? 'walk'
  const comparing = !!profile.compareActive
  const walking = practice !== 'predict'
  const walks = useMemo(() => walkRows(profile.walks ?? [], lookup), [profile.walks])
  const compareItems = useMemo(() => (profile.comparisons ?? []).map(e => ({ ...e, group: byGroup.get(e.groupId)! })), [profile.comparisons])
  const session = profile.compare
  const compareResult = compareItems.find(e => e.id === (detail || session?.resultId))
  const group = compareResult?.group ?? (session && byGroup.get(session.draft.groupId))
  const scores = useMemo(() => score(entries, lookup), [entries])
  const activeBank = walking ? walkBank : bank
  const rangeKey = walking ? 'walkRange' : 'dateRange'
  const activeRange = prefs[rangeKey]
  const range = comparing ? prefs.comparisonRange : activeRange
  const pools = useMemo(() => groups(activeBank, scores, stars, activeRange, walks, profile.revealed),
    [activeBank, scores, stars, activeRange, walks, profile.revealed])
  const special = useMemo(() => drillPools(pools.all, walking), [pools.all, walking])
  const year = range?.start.slice(0, 4)
  const rangeText = !range
    ? '全部时间'
    : range.start === year + '-01-01' && range.end === year + '-12-31'
      ? year + ' 年'
      : '自定义时间'
  const completed = [...entries, ...walks, ...compareItems]
  const today = completed.filter((e) => e.day === date).length
  const selectedId = detail || training.resultId
  const predicted = !walking ? scores.find((e) => e.id === selectedId) : undefined
  const walked = walking ? walks.find((e) => e.id === selectedId) : undefined
  const result = predicted ?? walked
  const similar = useMemo(() => result && !comparing ? similarCase(result.tape, pools.all, profile, lookup) : undefined,
    [result, comparing, pools.all, profile])
  const current = result?.tape ?? lookup.get(training.id)!
  const draft = training.walk ?? startWalk(prefs.walkLength)
  const walk = useMemo(() => walked?.summary ?? simulate(current, draft.decisions), [walked, current, draft.decisions])
  const live = walking && !result && draft.live
  const planning = walking && !result && !live && !draft.observing && !draft.action && (!!walk.account || !walk.canAdd) && hasFullReplay(current)
  const liveData = live ? liveReading(current, draft.decisions.length, live, walk) : undefined
  const settled = live && live.tick === closingTick(live.interval) ? decisionFrom(draft, walk) : undefined
  const chartWalk = settled ? simulate(current, [...draft.decisions, settled]) : walk
  const isReplay = planning || !!liveData || walked?.decisions.some(d => d.fills !== undefined)
  const intraday = !settled ? liveData : undefined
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
    if (Object.hasOwn(v, 'comparisonRange')) {
      const keep = session?.resultId || hasSelection(session)
      if (keep) notify('新范围从下一组生效。')
      const compare = keep ? session :
        drawComparison(session?.mode ?? compareModes[0], v.comparisonRange, compareItems, session) ??
        drawComparison(compareModes[0], v.comparisonRange, compareItems, session)
      return save({ ...profile, prefs: { ...prefs, ...v }, compare })
    }
    if (!Object.hasOwn(v, rangeKey)) return adjust(v)
    const updated = changeRange(profile, v[rangeKey], activeBank, scores, rangeKey)
    if (updated === profile) return notify('该时间范围不可用，保留原设置。')
    if (!training.resultId && !inProgress(training) && training.drill) {
      const pool = drillPools(activeBank.filter(t => inDateRange(t, v[rangeKey])), walking)[training.drill]
      updated.training = drawDrill(pool, training.drill, profile) ??
        drawTraining(groups(activeBank, scores, stars, v[rangeKey], walks, profile.revealed), 'all', profile, scores)!
    }
    if (training.resultId || inProgress(training)) notify('新范围从下一题生效。')
    else if (updated.training.mode !== training.mode || updated.training.drill !== training.drill) notify('范围内没有此模式的题目，已切换至随机练习。')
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
  const switchPractice = (to: keyof typeof practiceNames) => {
    focusDay(undefined)
    if (to === 'compare') {
      save({ ...profile, compareActive: true, compare: session ?? preferredComparison(profile) })
      return
    }
    if (to === practice) {
      if (comparing) save({ ...profile, compareActive: false })
      return
    }
    const paused = profile.sessions?.[to]
    const toRange = to === 'walk' ? prefs.walkRange : prefs.dateRange
    const toBank = to === 'walk' ? walkBank : bank
    const resume = paused && (paused.resultId || inProgress(paused) ||
      (inDateRange(lookup.get(paused.id)!, toRange) && !profile.revealed?.includes(paused.id)))
    const target = resume ? paused : drawTraining(
      groups(toBank, scores, stars, toRange, walks, profile.revealed), 'all', profile, scores)!
    save({ ...profile, compareActive: false, prefs: { ...prefs, practice: to },
      sessions: { ...profile.sessions, [practice]: training, [to]: undefined }, training: target })
  }
  const practiceSwitch = (
    <div className="practice-switch" role="group" aria-label="训练方式">
      {practices.map(k => <button key={k} aria-pressed={(comparing ? 'compare' : practice) === k}
        onClick={() => switchPractice(k)}>{practiceNames[k]}</button>)}
    </div>
  )
  const openTraining = (target: Training, switchToWalk = false, confirmed = false) => {
    const previous = switchToWalk ? profile.sessions?.walk : training
    if (!confirmed && previous && inProgress(previous) && !previous.resultId && (walking || switchToWalk)) {
      replace({ training: target, switchToWalk })
      return
    }
    replace(undefined)
    save({
      ...profile, training: target,
      ...(switchToWalk && { sessions: { ...profile.sessions, predict: training, walk: undefined }, prefs: { ...prefs, practice: 'walk' } }),
    })
    go(0)
  }
  const next = (mode?: Mode, drill?: Drill) => {
    if (!mode && !drill) drill = training.drill
    mode ??= drill ? 'stock' : training.mode
    const target: Training | undefined = drill
      ? drawDrill(special[drill], drill, profile) ?? drawTraining(pools, 'all', profile, scores)
      : drawTraining(pools, mode, profile, scores)
    if (!target) return notify('当前时间范围没有题目，请调整训练设置。')
    if (target.mode !== mode) notify('该模式暂无可练题目，已切换至范围内的随机练习。')
    if (!result && target.id === training.id && target.mode === training.mode && target.drill === training.drill) {
      go(0)
      if (mode === target.mode) notify('当前范围和模式下只有这一题')
      return
    }
    openTraining(target)
  }
  const editWalk = (patch: Partial<WalkDraft>) => save((p) => ({
    ...p,
    revealed: (patch.live || patch.observing || patch.decisions?.length) && !p.revealed?.includes(training.id)
      ? [...(p.revealed ?? []), training.id] : p.revealed,
    prefs: patch.total ? { ...p.prefs, walkLength: patch.total } : p.prefs,
    training: { ...p.training, walk: { ...draft, ...patch } },
  }))
  // A click can land while a timer update is waiting to render. Keep both
  // the price the user actually clicked and the furthest revealed tick.
  const updateLive = (next: Playback) => save(p => {
    const current = p.training.walk
    if (p.training.id !== training.id || !current?.live || current.decisions !== draft.decisions) return p
    const tick = Math.max(current.live.tick, next.tick)
    const fills = next.fills.length > current.live.fills.length ? next.fills : current.live.fills
    return { ...p, training: { ...p.training, walk: { ...current, live: { ...current.live, tick, fills } } } }
  })
  const finishWalk = (result: Pick<WalkEntry, 'decisions' | 'bearishFrom'>) => {
    const entry: WalkEntry = {
      id: crypto.randomUUID(), caseId: current.id, day: dayId(), created: Date.now(), ...result, total: draft.total,
      drawings: training.drawings,
    }
    save((p) => p.training !== training ? p : {
      ...p, walks: [entry, ...(p.walks ?? [])],
      revealed: p.revealed?.includes(current.id) ? p.revealed : [...(p.revealed ?? []), current.id],
      training: { ...training, walk: undefined, drawings: undefined, resultId: entry.id },
    })
    updateDate(entry.day)
    if (today + 1 === goal) notify('今日目标达成！可以继续练习或回看记录。')
    focusDay(undefined)
    window.scrollTo(0, 0)
  }
  const callBearish = () => {
    if (!walking || training.resultId || detail) return
    const result = bearishWalk(current, draft, walk, planning)
    if (result) finishWalk(result)
  }
  const advance = () => {
    const decision = planning
      ? skipDay(draft, walk, replayInterval(current.symbol, current.bars[N + draft.decisions.length][0]))
      : decisionFrom(draft, walk)
    if (!decision || !walking || training.resultId || detail) return
    const decisions = [...draft.decisions, decision]
    if (decisions.length === draft.total) return finishWalk({ decisions })
    focusDay(undefined)
    editWalk({ ...startWalk(draft.total), decisions, action: undefined })
    window.scrollTo(0, 0)
  }
  const replay = (e: Scored | WalkRow) => openTraining({
    mode: 'all', id: e.caseId, draft: emptyDraft(), seen: [e.caseId],
    walk: startWalk('total' in e ? e.total : e.horizon === 3 ? 5 : e.horizon),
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
      if (p.compareActive || p.prefs.practice !== 'predict' || p.training.id !== entry.caseId || p.training.resultId) return p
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
  const openCompare = (next: CompareSession) => {
    replaceCompare(undefined)
    save({ ...profile, compare: next })
    go(0)
  }
  const nextGroup = (mode = session?.mode ?? compareModes[0]) => {
    const next = drawComparison(mode, range, compareItems, session) ?? drawComparison(compareModes[0], range, compareItems, session)
    if (!next) {
      save({ ...profile, compare: undefined })
      return
    }
    if (!session?.resultId && next.draft.groupId === session?.draft.groupId && next.mode === session?.mode) {
      notify('当前范围和模式下只有这一组')
      return
    }
    if (!session?.resultId && hasSelection(session)) replaceCompare(next)
    else openCompare(next)
  }
  const advanceGroup = () => {
    if (!session || session.resultId || detail) return
    const { draft: d } = session
    const choice = lockChoice(d)
    if (!choice) return
    if (!d.first) {
      save({ ...profile, revealed: [...new Set([...(profile.revealed ?? []), d.groupId])],
        compare: { ...session, draft: { ...d, first: choice, pick: undefined, reason: '' } } })
    } else {
      const entry: CompareEntry = {
        groupId: d.groupId, first: d.first, second: choice,
        id: crypto.randomUUID(), created: Date.now(), day: dayId(),
      }
      save({ ...profile, comparisons: [entry, ...(profile.comparisons ?? [])], compare: { ...session, resultId: entry.id } })
      updateDate(entry.day)
      if (today + 1 === goal) notify('今日目标达成！可以继续练习或回看记录。')
    }
    window.scrollTo(0, 0)
  }
  const compareRecords = {
    items: compareItems, detail: (e: CompareEntry) => go(page, e.id), start: () => go(0),
  }
  const walkRecords = {
    items: walks, stars, toggle, detail: (e: WalkRow, day?: number) => {
      go(page, e.id)
      if (day !== undefined) focusDay({ day })
    }, start: () => go(0),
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
                <h1>{comparing ? '审美复盘' : walking ? '推演复盘' : '判断复盘'}</h1>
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
                    className={comparing ? 'mode-button' : 'mode-button single-mode'}
                    label="切换练习模式"
                    button={
                      <>
                        <Shuffle size={17} />
                        {comparing ? session?.mode ?? compareModes[0] : training.drill ? drills[training.drill] : modeNames[training.mode]}
                        <ChevronDown size={15} />
                      </>
                    }
                  >
                    {(dismiss) => comparing ? (
                      <>
                        <strong>同日对照</strong>
                        {compareModes.map(k => {
                          const count = comparePool(k, range).length
                          return <button key={k} disabled={!count} onClick={() => {
                            dismiss()
                            if (session?.mode !== k) nextGroup(k)
                          }}>{k}<small>{count} 组</small>{session?.mode === k && <Check size={15} />}</button>
                        })}
                      </>
                    ) : (
                      <>
                        <div className="mode-list">
                          <strong>训练模式</strong>
                          {modes.filter(k => !walking || !['wrong', 'stock', 'index'].includes(k)).map((k) => (
                            <Fragment key={k}>
                              {k === 'main' && <strong className="mode-subhead">板块专项</strong>}
                              <button
                                disabled={!pools[k].length}
                                onClick={() => {
                                  dismiss()
                                  if (k !== training.mode || training.drill) next(k)
                                }}
                              >
                                {modeNames[k]}
                                <small>{pools[k].length} 题</small>
                                {k === training.mode && !training.drill && <Check size={15} />}
                              </button>
                            </Fragment>
                          ))}
                        </div>
                        <div className="mode-list">
                          <strong>短线专项 · 个股</strong>
                          {drillKeys.filter(k => k !== 'minute').map(k => <button key={k} disabled={!special[k].length} onClick={() => {
                            dismiss()
                            if (training.drill !== k) next(undefined, k)
                          }}>
                            {drills[k]}<small>{special[k].length} 题</small>
                            {training.drill === k && <Check size={15} />}
                          </button>)}
                        </div>
                      </>
                    )}
                  </Menu>
                </div>
              </div>
            )}
            {comparing ? group && session ? (
              <ComparePanel key={group.id} group={group} result={compareResult} draft={session.draft}
                edit={patch => save({ ...profile, compare: { ...session, draft: { ...session.draft, ...patch } } })}
                history={!!detail} advance={advanceGroup} next={() => nextGroup()} skip={() => nextGroup()} />
            ) : (
              <section className="card empty">
                <h2>所选日期没有同日对照组</h2>
                <p>扩大时间范围，或继续使用单股训练。</p>
                <button className="primary" onClick={() => show('settings')}>调整日期</button>
              </section>
            ) : <div className={'workspace' + (result ? ' showing-result' : '')}>
              <Chart
                key={'chart:' + (result?.id ?? [prefs.practice, training.mode, current.id].join(':'))}
                drawings={(result ?? training).drawings}
                sketch={sketch}
                tape={current}
                reveal={walking ? chartWalk.steps.length : predicted?.horizon || 0}
                walk={walking ? {
                  total: walked?.total ?? draft.total, complete: !!walked,
                  focus, levels: walked ? undefined : planLevels(walk, draft.decisions),
                  unit: isReplay ? replayPriceUnit(current, chartWalk.steps.length + Number(!!intraday)) : undefined,
                  current: intraday && {
                    ...formingBar(current, chartWalk.steps.length, intraday.prices, intraday.quote.volume, draft.live?.interval),
                    interval: draft.live?.interval,
                    price: intraday.quote.price, move: intraday.move, tick: intraday.prices.length - 1,
                  },
                  opening: !walked && !intraday && draft.observing ? openingReading(current, draft.decisions.length).price : undefined,
                  marks: [
                    ...chartWalk.trades.map(t => ({ ...t, action: t.action === 'buy' ? 'buy' as const : 'sell' as const })),
                    ...intraday ? intraday.receipts.map(fill => ({
                      ...fill, day: draft.decisions.length + 1, price: intraday.prices[fill.tick] / current.bars[0][4] * 100,
                    })) : [],
                  ],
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
                  pending={!!profile.pendingWalk}
                  onNext={() => {
                    if (detail) return replay(walked)
                    if (!profile.pendingWalk) return next()
                    save({ ...profile, training: profile.pendingWalk, pendingWalk: undefined })
                    go(0)
                  }}
                  reflect={(reflection) => save((p) => ({
                    ...p, walks: p.walks?.map((e) => e.id === walked.id ? { ...e, reflection } : e),
                  }))}
                />
              ) : liveData ? (
                <LivePanel key={current.id} tape={current} draft={draft} data={liveData} updateLive={updateLive} advance={advance} />
              ) : planning ? (
                <DayPlan key={current.id + draft.decisions.length} tape={current} draft={draft}
                  summary={walk} locate={locate} edit={editWalk} advance={advance} onBearish={callBearish} />
              ) : walking && draft.observing ? (
                <FeedbackPanel tape={current} draft={draft} edit={editWalk} advance={advance} />
              ) : walking ? (
                <WalkPanel
                  key={current.id + draft.decisions.length}
                  tape={current}
                  draft={draft}
                  summary={walk}
                  locate={locate}
                  edit={editWalk}
                  advance={advance}
                  onBearish={callBearish}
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
            </div>}
            <div className="row between training-foot">
              <div className="row">
                <Lightbulb size={17} />
                <span>
                  {comparing
                    ? '按判断日收盘到第 3 个交易日收盘的涨跌幅排名。三只都没涨时，全部放弃算选对。'
                    : !detail && result && !inDateRange(current, range)
                    ? '保留本题，下一题将按所选时间范围抽取。'
                    : live
                      ? liveData?.account
                        ? '每手 100 股，按右侧现价模拟成交。日 K 标记 B 买入、S 卖出、T 当日有买有卖。'
                        : '旧版推演按整仓买卖，仅计算收益率。'
                    : planning
                      ? '先看日 K，再决定是否进入同一只股票的次日分时。每天收盘后回到日 K。'
                    : walked?.bearishFrom !== undefined
                      ? '看空按判断日收盘至期末收盘的涨跌验证。跳过期间保持空仓，股价涨跌不计入模拟盈亏。'
                    : walked
                      ? '本轮按每日收盘计算收益和回撤，未平仓按最后一天收盘价估值。'
                    : walking && draft.observing && !result
                      ? '图表保留到前一日收盘。开盘后只记录选择，收盘再看日内走势。'
                    : walking
                      ? '收盘决策，次日开盘模拟执行。价格已折算，未计费用与滑点。'
                    : result
                      ? '图中高亮区域为判断日之后的真实走势。复盘笔记会自动保存在本机。'
                      : tips[entries.length % tips.length]}
                </span>
              </div>
              {!comparing && result && <button className="secondary similar" disabled={!similar}
                title={similar ? '同形态、量价接近，未看过结局' : '当前范围没有同形态新题'}
                onClick={() => similar && openTraining({ ...similar,
                  retryPeriod: predicted?.horizon, walk: walked ? startWalk(walked.total) : undefined })}>
                {similar ? '练相似新题' : '暂无相似新题'}
              </button>}
              <button className="plain" onClick={() => show('help')}>
                <CircleHelp size={16} />
                训练说明
              </button>
            </div>
          </>
        )}
        {page !== 0 && !detail && <div className="records-switch">{practiceSwitch}</div>}
        {comparing && !detail && page === 1 && <CompareHistory {...compareRecords} />}
        {comparing && !detail && page === 2 && <CompareGrowth {...compareRecords} />}
        {!comparing && walking && page === 1 && <WalkHistory key={practice} {...walkRecords} active={!detail} />}
        {!comparing && walking && page === 2 && <WalkGrowth key={practice} {...walkRecords} active={!detail} review={growthReview} />}
        <HistoryPage
          active={!comparing && !walking && page === 1 && !detail}
          items={scores}
          stars={stars}
          start={() => go(0)}
          detail={(e) => go(1, e.id)}
          toggle={toggle}
        />
        {!comparing && !walking && page === 2 && !detail && (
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
      {compareReplacement && (
        <Modal label="结束当前对照？" onClose={() => replaceCompare(undefined)}>
          <p>换组会放弃当前选择和理由，本组不计入训练记录。</p>
          <div className="row">
            <button className="secondary" onClick={() => replaceCompare(undefined)}>取消</button>
            <button className="primary" onClick={() => openCompare(compareReplacement)}>放弃并换组</button>
          </div>
        </Modal>
      )}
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
        <Settings bank={activeBank} prefs={prefs} training={training} comparing={comparing} comparison={session}
          apply={applySettings} close={close} />
      )}
      {dialog === 'help' && (
        <Help walkCount={walkBank.length} count={bank.length} stocks={stockCount} indices={bank.length - stockCount} close={close} />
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
