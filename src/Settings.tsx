import { useRef, useState } from 'react'
import { FileText, ShieldCheck, Trash2, Upload } from 'lucide-react'
import { providers, validModel, type Connection } from './ai.ts'
import { Modal } from './ui.tsx'
import type { Entry, Preferences, Profile, Skill, Tape } from './types'
import { inProgress, horizons, inDateRange, judgmentDate, validRange } from './engine.ts'
import { readSkill, saveSkills } from './skills.ts'
import { comparePool, hasSelection } from './compare.ts'

type LibraryProps = {
  skills: Skill[]
  entries: Entry[]
  storageError?: string
  onChange: (skills: Skill[]) => void
}

function SkillLibrary({ skills, entries, storageError, onChange }: LibraryProps) {
  const picker = useRef<HTMLInputElement>(null)
  const [removing, remove] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, warn] = useState('')
  const change = async (file?: File) => {
    warn('')
    setBusy(true)
    try {
      const next = file
        ? [await readSkill(file, skills, entries), ...skills]
        : skills.filter((s) => s.id !== removing)
      saveSkills(next)
      onChange(next)
      remove(undefined)
    } catch (e) {
      warn(e instanceof Error ? e.message : '更新 Skill 库失败。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <input
        type="file"
        ref={picker}
        hidden
        accept=".md,.txt"
        aria-label="选择 Skill 文件"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void change(file)
        }}
      />
      <button
        className="upload-skill"
        aria-label="上传 Skill"
        onClick={() => picker.current?.click()}
        disabled={busy || !!storageError}
      >
        <span className="row"><Upload size={18} />上传 Skill</span>
        <small>SKILL.md 或其他 .md、.txt 文件 · 最大 64 KB</small>
      </button>
      {(storageError || error) && <p className="red" role="alert">{storageError || error}</p>}
      <div className="skill-list">
        {skills.map((s) => (
          <div key={s.id} className="row skill-item">
            <FileText size={18} />
            <div>
              <strong>{s.name}</strong>
              {removing === s.id ? (
                <small>删除本机副本？保留原文件和历史预测。</small>
              ) : (
                <details>
                  <summary>查看全文 · {s.content.length.toLocaleString()} 字符</summary>
                  <pre>{s.content}</pre>
                </details>
              )}
            </div>
            {removing === s.id ? (
              <div className="row">
                <button onClick={() => remove(undefined)}>取消</button>
                <button className="red" disabled={busy} onClick={() => change()}>确认删除</button>
              </div>
            ) : (
              <button className="icon" disabled={busy} aria-label={'删除 ' + s.name} onClick={() => remove(s.id)}>
                <Trash2 />
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="privacy">
        <ShieldCheck size={18} />
        <span>
          上传只保存到本机。选中 Skill 提交预测时，所选模型会收到该文件全文。使用云端模型前，请检查内容，移除密钥和敏感信息。原生 AI 和事后复盘不带 Skill。
        </span>
      </div>
    </>
  )
}

export function AISettings({
  ai, save, close, openLibrary, ...library
}: LibraryProps & {
  ai: Connection | null
  save: (v: Connection | null) => void
  close: () => void
  openLibrary: boolean
}) {
  const [manage, setManage] = useState(openLibrary)
  const [provider, select] = useState(ai?.provider ?? 'deepseek')
  const [model, set] = useState(ai?.model ?? providers.deepseek.model)
  const [key, input] = useState(ai?.apiKey ?? '')
  const local = provider === 'local'
  return (
    <Modal label="AI 设置" onClose={close}>
      <div className="row ai-tabs">
        <button aria-pressed={!manage} onClick={() => setManage(false)}>模型连接</button>
        <button aria-pressed={manage} onClick={() => setManage(true)}>Skill 库 · {library.skills.length}</button>
      </div>
      {manage ? <SkillLibrary {...library} /> : (
        <>
          <p>连接后可在「成长分析」生成复盘报告，也可在「方向预测」使用同题预测和单题复盘。</p>
          <div className="row option-row">
            {(['deepseek', 'glm', 'local'] as const).map((k) => (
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
            <input
              value={model}
              onChange={(e) => set(e.target.value)}
              maxLength={local ? 96 : 64}
              placeholder={local ? '本机已加载的模型 ID' : providers[provider].model}
            />
          </label>
          {model && !validModel(provider, model) && (
            <small className="red">请核对模型名称，使用无联网搜索功能的普通对话模型。</small>
          )}
          {local ? (
            <small className="local-endpoint">
              仅连接本机兼容接口 {providers.local.url}。请使用已关闭工具、联网和转发的本地推理服务。
            </small>
          ) : (
            <label>
              API Key
              <input
                type="password"
                value={key}
                onChange={(e) => input(e.target.value)}
                autoComplete="off"
                maxLength={512}
                placeholder="仅在本次打开期间使用"
              />
            </label>
          )}
          <div className="privacy">
            <ShieldCheck size={19} />
            <span>
              预测使用截至判断日的匿名指标和周期，禁止模型联网、调用工具或猜标的。单题复盘另含你的选项和验证指标。成长复盘仅提供匿名汇总。
              {local
                ? '选择 Skill 时，正文仅交给本机模型。'
                : '选用 Skill 提交预测时，将向 ' + providers[provider].title + ' 发送该 Skill 全文。密钥仅存内存，请求可能收费。'}
            </span>
          </div>
          <div className="row between">
            {ai && <button className="secondary" onClick={() => save(null)}>断开</button>}
            <button
              className="primary"
              disabled={(!local && !/^[!-~]{1,512}$/.test(key.trim())) || !validModel(provider, model)}
              onClick={() => save({ provider, model, apiKey: local ? '' : key.trim() })}
            >
              应用设置
            </button>
          </div>
        </>
      )}
    </Modal>
  )
}

export function Settings({
  bank,
  prefs,
  training,
  comparing,
  comparison,
  apply,
  close,
}: {
  bank: Tape[]
  prefs: Preferences
  training: Profile['training']
  comparing: boolean
  comparison?: Profile['compare']
  apply: (n: Partial<Preferences>) => void
  close: () => void
}) {
  const [goal, set] = useState(prefs.goal)
  const [horizon, choose] = useState(prefs.horizon)
  const predicting = prefs.practice === 'predict'
  const currentRange = comparing ? prefs.comparisonRange : predicting ? prefs.dateRange : prefs.walkRange
  const [start, setStart] = useState(currentRange?.start ?? '')
  const [end, setEnd] = useState(currentRange?.end ?? '')
  const years = [...new Set(bank.map((t) => judgmentDate(t).slice(0, 4)))].sort().reverse()
  const range = start || end ? { start, end } : undefined
  const changed = range?.start !== currentRange?.start || range?.end !== currentRange?.end
  const valid = !range || validRange(range)
  const count = !valid ? 0 : comparing ? comparePool('综合对照', range).length : bank.filter((t) => inDateRange(t, range)).length
  const error = !valid
    ? '起始日期不能晚于结束日期。'
    : !count ? '该时间范围没有题目，请调整日期。' : ''
  const keep = comparing ? comparison?.resultId ? '复盘' : hasSelection(comparison) ? '草稿' : ''
    : training.resultId ? '复盘' : inProgress(training) ? '草稿' : ''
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
      {comparing ? <small>完成一组初选和复选计 1 题。三种训练方式共用每日目标。</small> : prefs.practice !== 'predict' ? (
        <small>完成一轮推演计 1 题。推演天数可在每轮起始日选择。</small>
      ) : (
        <>
          <h3>方向预测周期</h3>
          <div className="row option-row">
            {horizons.map((n) => (
              <button key={n} onClick={() => choose(n)} aria-pressed={horizon === n}>
                {n} 日
              </button>
            ))}
          </div>
        </>
      )}
      <form
        className="date-settings"
        onSubmit={(e) => {
          e.preventDefault()
          if (!error) {
            apply({
              goal,
              ...(horizon !== prefs.horizon && { horizon }),
              ...(changed && (comparing ? { comparisonRange: range } : predicting ? { dateRange: range } : { walkRange: range })),
            })
            close()
          }
        }}
      >
        <div className="row between">
          <h3>题库时间范围</h3>
          <strong aria-live="polite">可用 {count} {comparing ? '组' : '题'}</strong>
        </div>
        <small>按{!comparing && prefs.practice !== 'predict' ? '起始日' : '判断日'} T 筛选，含起止两天。留空的一侧不限。</small>
        <small>仅用于{comparing ? '审美训练' : predicting ? '方向预测' : '逐日推演'}。</small>
        <div className="option-row year-options">
          <button
            type="button"
            aria-pressed={!range}
            onClick={() => {
              setStart('')
              setEnd('')
            }}
          >
            全部时间
          </button>
          {years.map((year) => (
            <button
              type="button"
              key={year}
              aria-pressed={start === year + '-01-01' && end === year + '-12-31'}
              onClick={() => {
                setStart(year + '-01-01')
                setEnd(year + '-12-31')
              }}
            >
              {year} 年
            </button>
          ))}
        </div>
        <div className="range-inputs">
          <label>
            起始日期
            <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            结束日期
            <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
        {error ? (
          <p className="red" role="alert">{error}</p>
        ) : (
          <p aria-live="polite">
            {changed && keep ? '保留当前' + keep + '，新范围从下一题生效。' : '时间范围只影响抽题，不影响历史统计。'}
          </p>
        )}
        <button type="submit" className="primary" disabled={!!error}>保存设置</button>
      </form>
    </Modal>
  )
}

export function Help({
  close,
  count,
  walkCount,
  stocks,
  indices,
}: {
  close: () => void
  count: number
  walkCount: number
  stocks: number
  indices: number
}) {
  return (
    <Modal label="训练说明" onClose={close}>
      <h3>审美训练</h3>
      <p>初选时看日 K，复选时再看次日开盘。两次都选三日累计涨幅最大的股票。以判断日收盘为起点，第 3 个交易日收盘为终点，涨幅相同可并列。三只都没涨时，选「全部放弃」算对。旧版练习可在记录中查看，不计入新统计。</p>
      <h3>逐日推演</h3>
      <p>一轮 1、5 或 10 个交易日。先看日 K，想找买卖点时点「进入次日分时」。也可以观望或持有一天，直接看到次日收盘。</p>
      <p>空仓时点「看空」，跳过剩余交易日，直接复盘。期末收盘低于看空当天收盘算命中，高于算未命中，平盘单列。跳过期间保持空仓，不模拟做空。</p>
      <p>1 倍速每秒推进 1 分钟，午休自动跳过。可暂停、逐分钟推进、加速至 8 倍或直接到收盘。右侧显示未复权现价和当日累计成交量。换手率按昨日流通股本估算。没有开盘量时，09:31 开始显示量和换手率。</p>
      <p>每轮模拟本金 100 万元，1 手按 100 股。可直接输入手数，或点「可买」「可卖」填入上限，再点买入或卖出。可分批交易，今天买入的部分下一交易日起可卖。每个时点限一笔，无成交的分钟和收盘后不能下单。</p>
      <p>成交按已显示的开盘价或分钟收盘价模拟。动效只连接已揭晓的价格，不模拟排队、费用和滑点。卖出按持仓均价计算盈亏，本轮盈亏包含持仓浮动。跨日复权变化按模拟补差处理。</p>
      <p>左侧浅黄色列是今天的日 K。实体、累计量和指标每分钟更新。影线先跟随已出现的分钟价格，每满 5 分钟补全该段高低点。累计成交量与前 5 日的全天均量比较。日 K 按当前交易日前复权，以元显示。大盘成交额和市值在收盘后更新。</p>
      <p>分时图逐笔标出 B 买入、S 卖出。日 K 按天合并，当天有买有卖标 T。悬停查看时间、手数和成交价。</p>
      <p>重练没有完整分时的旧题时，保留原来的日 K 推演。收盘选操作，次日开盘模拟执行。无量、全天一字上涨时买入或一字下跌时卖出，按未成交处理。也可以点「查看次日开盘」只做观察，当天不交易。</p>
      <p>期末持仓按收盘价估值。最大回撤按初始资金和每日收盘净值计算。买入持有对照为首个推进日开盘至最后一天收盘。图中买卖标记对应模拟成交日。</p>
      <h3>方向预测</h3>
      <p>
        观察 60 根匿名日 K。预测第 N 个交易日收盘相对判断日 T
        的涨跌。选择依据或写下理由后提交。若收盘持平，完成次数加一，正确率不变。
      </p>
      <h3>怎样读图</h3>
      <p>点击成交额所在行查看市场环境。总市值和流通 A 股市值按所选日收盘计算，开盘阶段沿用上个已揭晓收盘日。样本涨跌家数仅覆盖题库个股。固定产业对照只用于比较同期表现。</p>
      <p>部分近期个股可回看已揭晓日的 1 分钟走势。在「逐日推演」中选「竞价观察」，分时图上方可查看实际竞价成交量。只有单独核实过的 09:25 成交量会标为竞价量。</p>
      <p>
        方向预测和仅有日 K 的旧推演将首日收盘折算为 100。红柱表示收盘不低于开盘，绿柱相反。报价颜色按相对昨收的涨跌显示。量比是当天成交量除以前 5
        个交易日均量。
      </p>
      <p>
        默认展示最新一天的量价。移动光标可同步查看每天的 K 线和指标。点击锁定，按 ← 或 → 逐日查看，按 Esc
        回到最新。揭晓后可定位判断日。
      </p>
      <p>
        「指标」可叠加上证或深成走势，独立开关成交量、大盘成交额、MACD 和
        RSI。大盘成交额取上证综指和深证综指的成交额之和，以人民币计，不含北交所。涨跌幅看上证综指和深证成指，柱子颜色跟随上证相对前收的涨跌。
      </p>
      <h3>画线和图解</h3>
      <p>点「图解」查看《笑傲股市》、蜡烛图与缠论示例。点均线或副图名称查看指标用法，移动光标对照当天读数。关闭图解即可继续答题。</p>
      <p>点「画线」后，在主图点一次画水平线，点两次或拖动画趋势线、延长线和矩形。点线选中，拖动圆点调整。画线随本轮保存，重新练习从空白图开始。</p>
      <p>红边金色菱形表示估算的收盘涨停。题库使用后复权价，特殊限幅、除权等情况下可能有误差。标记不影响模拟成交。</p>
      <h3>和 AI 同题预测</h3>
      <p>
        在 AI 设置中连接模型，按需上传 Skill。答题时可选原生 AI、一个 Skill 或不参与。
        你的判断和 AI 的理由一同揭晓。AI 仅获得判断日及以前的匿名指标，禁止联网查答案。
        选用 Skill 后，模型会收到该文件全文，不执行脚本或加载外部资料。成长分析按模型和 Skill 分开计算同题正确率。
      </p>
      <h3>成长复盘</h3>
      <p>审美训练统计初选、复选和全部放弃。逐日推演中的开盘观察按参与、等待、放弃分别统计开盘至收盘的走势。两类统计均在本机完成。</p>
      <p>逐日推演和方向预测还可选择最近一周（含今天的 7 天）或最近 N 道题，离线保存报表或连接 AI 生成报告。范围按完成时间计算，沿用页面的首答筛选，报告分别保存在「历史报告」里。</p>
      <h3>题库与复习</h3>
      <p>
        三种训练方式各自按起始日或判断日筛选题目。训练记录可单独重练范围外的原题，下一题回到所选范围。
      </p>
      <p>
        逐日推演有 {walkCount} 道完整分时题。方向预测有 {count} 道历史题，含 {stocks} 道个股、{indices}{' '}
        道指数。另有 {comparePool('综合对照').length} 组同日审美题。可在练习模式中选择交易板块、形态和短线专项。首板指当日估算涨停且前五日无估算涨停。错题按周期分别追踪。练相似新题会选同类形态、近期量价接近且未见结局的题目。
      </p>
      <p>样本经过筛选，只用于训练。历史方向正确率无法代表未来表现。</p>
      <div className="keys">
        方向预测 <kbd>↑</kbd> 看涨 <kbd>↓</kbd> 看跌 <kbd>Enter</kbd> 提交
      </div>
    </Modal>
  )
}
