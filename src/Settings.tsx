import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { providers, type Connection } from './ai.ts'
import { Modal } from './ui.tsx'
import type { Preferences } from './types'
import { horizons } from './engine.ts'

export function AISettings({
  ai,
  save,
  close,
}: {
  ai: Connection | null
  save: (v: Connection | null) => void
  close: () => void
}) {
  const [provider, select] = useState(ai?.provider ?? 'deepseek')
  const [model, set] = useState(ai?.model ?? providers.deepseek.model)
  const [key, input] = useState(ai?.apiKey ?? '')
  return (
    <Modal label="AI 复盘设置" onClose={close}>
      <p>提交判断后可按需生成 AI 复盘。无需配置也能使用本地盘面分析。</p>
      <div className="row option-row">
        {(['deepseek', 'glm'] as const).map((k) => (
          <button
            key={k}
            aria-pressed={provider === k}
            onClick={() => {
              if (k !== provider) {
                select(k)
                set(providers[k].model)
                input('')
              }
            }}
          >
            {providers[k].title}
          </button>
        ))}
      </div>
      <label>
        模型名称
        <input value={model} onChange={(e) => set(e.target.value)} maxLength={64} />
      </label>
      {model && !/^[A-Za-z0-9._-]+$/.test(model) && (
        <small className="red">请使用字母、数字、点、下划线和连字符。</small>
      )}
      <label>
        API Key
        <input
          type="password"
          value={key}
          onChange={(e) => input(e.target.value)}
          autoComplete="off"
          placeholder="仅在本次打开期间使用"
        />
      </label>
      <div className="privacy">
        <ShieldCheck size={19} />
        <span>
          密钥只保留在内存中。点击 AI
          深度复盘时会向所选服务商发送匿名统计指标、方向、周期、信心和依据标签，不含名称、日期、手写内容或文件。服务商可能按量收费。
        </span>
      </div>
      <div className="row between">
        {ai && (
          <button className="secondary" onClick={() => save(null)}>
            断开
          </button>
        )}
        <button
          className="primary"
          disabled={!key.trim() || !/^[A-Za-z0-9._-]{1,64}$/.test(model)}
          onClick={() => save({ provider, model, apiKey: key.trim() })}
        >
          应用设置
        </button>
      </div>
    </Modal>
  )
}

export function Settings({
  prefs,
  apply,
  close,
}: {
  prefs: Preferences
  apply: (n: Partial<Preferences>) => void
  close: () => void
}) {
  const [goal, set] = useState(prefs.goal)
  const [horizon, choose] = useState(prefs.horizon)
  return (
    <Modal label="训练设置" onClose={close}>
      <h3>每日目标</h3>
      <div className="row option-row">
        {[5, 10, 15, 20].map((n) => (
          <button key={n} onClick={() => set(n)} aria-pressed={goal === n}>
            {n} 题
          </button>
        ))}
      </div>
      <h3>预测周期</h3>
      <div className="row option-row">
        {horizons.map((n) => (
          <button key={n} onClick={() => choose(n)} aria-pressed={horizon === n}>
            {n} 日
          </button>
        ))}
      </div>
      <p>
        周期按交易日计算，调整后仅影响尚未提交的判断。训练记录、笔记和偏好保存在当前应用或浏览器的本地存储中。
      </p>
      <button
        className="primary"
        onClick={() => {
          apply({ goal, horizon })
          close()
        }}
      >
        保存设置
      </button>
    </Modal>
  )
}

export function Help({
  close,
  count,
  stocks,
  indices,
}: {
  close: () => void
  count: number
  stocks: number
  indices: number
}) {
  return (
    <Modal label="训练说明" onClose={close}>
      <h3>怎样完成一题</h3>
      <p>
        观察 60 根匿名日 K。预测第 N 个交易日收盘相对判断日 T
        的涨跌。选择依据或写下理由后提交。若收盘持平，完成次数加一，正确率不变。
      </p>
      <h3>怎样读图</h3>
      <p>
        首日收盘折算为
        100。红柱表示收盘不低于开盘，绿柱相反。报价颜色按相对昨收的涨跌显示。量比是当天成交量除以前 5
        个交易日均量。
      </p>
      <p>
        默认展示最新一天的量价。移动光标可同步查看每天的 K 线和指标。点击锁定，按 ← 或 → 逐日查看，按 Esc
        回到最新。揭晓后可定位判断日。
      </p>
      <p>
        「指标」可叠加上证或深成走势，独立开关成交量、大盘成交量、MACD 和
        RSI。大盘量为上证综指与深成指的行情手数之和，颜色跟随上证相对前收的涨跌。北交所题目也用沪深量能作参照。
      </p>
      <h3>题库与复习</h3>
      <p>
        {count} 道历史题，含 {stocks} 道个股、{indices}{' '}
        道指数。可在练习模式中选择沪深主板、创业板、科创板或北交所专项。形态标签仅在揭晓后公布。错题按周期分别追踪，答对原周期才算巩固。成长分析默认只看首次作答。
      </p>
      <p>样本经过筛选，只用于训练。历史方向正确率无法代表未来表现。</p>
      <div className="keys">
        <kbd>↑</kbd> 看涨 <kbd>↓</kbd> 看跌 <kbd>Enter</kbd> 提交
      </div>
    </Modal>
  )
}
