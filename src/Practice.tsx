import { useEffect, useState, type CSSProperties } from 'react'
import {
  ArrowRight,
  Check,
  ChevronDown,
  CircleCheck,
  CircleMinus,
  CircleX,
  LoaderCircle,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'
import { dirText, horizons, tags, signed, changeClass, statusText, type Scored } from './engine.ts'
import type { Direction, Draft, Entry, Horizon } from './types'
import { Mascot } from './Mascot.tsx'
import { Menu } from './ui.tsx'
import { analyze } from './review.ts'
import { contextMetrics } from './market.ts'
import { makePrompt, providers, requestReview, type Connection } from './ai.ts'

const prompts: Record<string, string> = {
  均线趋势: '哪条均线在拐头？价格在哪一侧？',
  量价关系: '这次放量或缩量和大盘同步吗？',
  支撑压力: '哪一段区间最关键？如何确认突破？',
  'K 线形态': '实体和影线分别说明了什么？',
  突破回踩: '突破后能否站稳？什么信号会推翻判断？',
  技术指标: '指标与价格走势是否相互印证？',
}
export function Question({
  draft,
  edit,
  horizon,
  period,
  submit,
}: {
  draft: Draft
  edit: (v: Partial<Draft>) => void
  horizon: Horizon
  period: (v: Horizon) => void
  submit: () => void
}) {
  const { direction, tags: selected, confidence, note } = draft
  const [error, warn] = useState('')
  const choose = (direction: Direction) => {
    edit({ direction })
    warn('')
  }
  const toggle = (text: string) => {
    edit({ tags: selected.includes(text) ? selected.filter((t) => t !== text) : [...selected, text] })
    warn('')
  }
  const send = () => {
    if (!direction) return warn('请先选择看涨或看跌')
    if (!selected.length && !note.trim()) return warn('请选择一项依据，或写下你的理由')
    submit()
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.repeat ||
        e.isComposing ||
        document.querySelector('dialog[open],.pop')
      )
        return
      const target = e.target as HTMLElement
      if (['TEXTAREA', 'INPUT', 'SELECT'].includes(target.tagName)) return
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        choose(e.key === 'ArrowUp' ? 'up' : 'down')
      }
      if (e.key === 'Enter' && target.tagName !== 'BUTTON') {
        e.preventDefault()
        send()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return (
    <section className="card question-card">
      <div className="question-top">
        <h2>走势判断</h2>
        <div className="row ask">
          预测未来
          <Menu
            label="选择预测周期"
            align="left"
            className="period"
            button={
              <>
                {horizon} 个交易日
                <ChevronDown size={14} />
              </>
            }
          >
            {(close) =>
              horizons.map((n) => (
                <button
                  key={n}
                  onClick={() => {
                    period(n)
                    close()
                  }}
                >
                  {n} 个交易日{horizon === n && <Check size={15} />}
                </button>
              ))
            }
          </Menu>
          的涨跌
        </div>
        <Mascot />
      </div>
      <div className="choices">
        <button className="bull" aria-pressed={direction === 'up'} onClick={() => choose('up')}>
          <TrendingUp />
          看涨
        </button>
        <button className="bear" aria-pressed={direction === 'down'} onClick={() => choose('down')}>
          <TrendingDown />
          看跌
        </button>
      </div>
      <div className="form-group">
        <h3>
          判断依据 <small>{selected.length > 1 ? '优先复盘首选依据' : '可多选'}</small>
        </h3>
        <div className="reasons">
          {tags.map((t) => (
            <button key={t} aria-pressed={selected.includes(t)} onClick={() => toggle(t)}>
              {t}
            </button>
          ))}
        </div>
        <div className="notes">
          <textarea
            maxLength={200}
            placeholder={prompts[selected[0]] ?? '写下你的判断逻辑…'}
            aria-label="判断理由"
            value={note}
            onChange={(e) => {
              edit({ note: e.target.value })
              warn('')
            }}
          />
          <span>{note.length}/200</span>
        </div>
      </div>
      <div className="confidence">
        <div className="row between">
          <h3>信心程度</h3>
          <strong>{confidence}%</strong>
        </div>
        <input
          type="range"
          min="50"
          max="100"
          step="5"
          aria-label="信心程度"
          value={confidence}
          style={{ '--confidence': (confidence - 50) * 2 + '%' } as CSSProperties}
          onChange={(e) => edit({ confidence: Number(e.target.value) })}
        />
        <div className="row between">
          <small>没把握</small>
          <small>非常确定</small>
        </div>
      </div>
      <div className="submit">
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <button className="primary" onClick={send}>
          提交判断
          <ArrowRight />
        </button>
      </div>
    </section>
  )
}

type ResultProps = {
  entry: Scored
  onNext: () => void
  history: boolean
  ai: Connection | null
  settings: () => void
  updateEntry: (id: string, change: Partial<Pick<Entry, 'reflection' | 'ai'>>) => void
}
export function Result({ entry: e, onNext, history, ai, settings, updateEntry }: ResultProps) {
  const { outcome, change, confidence, horizon, direction, note, tags, tape } = e
  const { before, after, lesson, metrics } = analyze(tape.bars, horizon, direction, tags, tape.warmup)
  const market = contextMetrics(tape)
  const [loading, setLoading] = useState(false)
  const [error, warn] = useState('')
  const ask = async () => {
    if (!ai) return settings()
    setLoading(true)
    warn('')
    try {
      const text = await requestReview(ai, makePrompt(e, { ...metrics, ...market.metrics }))
      updateEntry(e.id, { ai: text })
    } catch (e) {
      warn(e instanceof Error ? e.message : '无法获取复盘，请检查设置后重试。')
    } finally {
      setLoading(false)
    }
  }
  const Status = outcome === 'win' ? CircleCheck : outcome === 'loss' ? CircleX : CircleMinus
  return (
    <section className="card result-card">
      <div className="result-inner" tabIndex={0}>
        <div className={'row result-heading ' + outcome}>
          <Status />
          <h2>{statusText[outcome]}</h2>
          <span>{tape.theme}</span>
        </div>
        <div className="row between summary">
          <div>
            第 {horizon} 日收盘 <b className={changeClass(change)}>{signed(change)}</b>
          </div>
          <span>
            {dirText(direction)} · 信心 {confidence}%
          </span>
        </div>
        {outcome === 'flat' && <p>本题持平，不计入正确率。</p>}
        <div className="reason-view">
          <h3>我的判断</h3>
          {!!tags.length && (
            <div className="taglist">
              {tags.map((t) => (
                <span key={t}>{t}</span>
              ))}
            </div>
          )}
          {note && <p>{note}</p>}
        </div>
        <div className="row between">
          <h3>盘面复盘</h3>
          <button className="plain ai-button" onClick={ask} data-blind-ai="" disabled={loading}>
            {loading ? <LoaderCircle className="spin" size={16} /> : <Sparkles size={16} />}
            {loading
              ? '复盘中…'
              : !ai
                ? '配置 AI 复盘'
                : (e.ai ? '重新生成' : 'AI 深度复盘') + ' · ' + providers[ai.provider].title}
          </button>
        </div>
        {ai && <small>点击时仅发送匿名指标和选项，可能产生 API 费用。</small>}
        {error && (
          <p role="alert" className="red">
            {error}
          </p>
        )}
        {e.ai && (
          <div className="ai-result">
            <h3 className="row">
              <Sparkles size={16} />
              AI 复盘
            </h3>
            <p>{e.ai}</p>
          </div>
        )}
        {[
          ['当时', before],
          ['大盘', market.text],
          ['验证', after],
          ['练习', lesson],
        ].map(([k, text]) => (
          <div key={k} className="explain">
            <b>{k}</b>
            <span>{text}</span>
          </div>
        ))}
        <label className="reflection">
          复盘笔记
          <textarea
            value={e.reflection || ''}
            onChange={(ev) => updateEntry(e.id, { reflection: ev.target.value })}
            maxLength={500}
            placeholder="下次遇到相似走势，想先确认什么？"
          />
        </label>
      </div>
      <button className="primary" onClick={onNext}>
        {history ? '重新盲测' : '下一题'}
        <ArrowRight />
      </button>
    </section>
  )
}
