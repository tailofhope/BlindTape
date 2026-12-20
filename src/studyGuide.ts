import type { Quotes } from './quotes'
import { formatAmount } from './market.ts'
import type { Preferences } from './types'

export type StudyKey = 'MA' | 'VOL' | 'MARKET' | 'MACD' | 'RSI' | 'benchmark' | 'quote' | 'limitUp'
type StudyLesson = {
  name: string
  look: string
  check: string
  drill: string
  reading: (data: Quotes, i: number, prefs: Preferences) => string
}

const value = (n: number | null) =>
  n === null ? '—' : n.toFixed(n !== 0 && Math.abs(n) < 0.005 ? 4 : 2)
const percent = (n: number) => (n > 0 ? '+' : '') + value(n) + '%'

// Keep the examples tied to the cursor, including when revisiting an earlier day in a walk.
export const studyGuide: Record<StudyKey, StudyLesson> = {
  MA: {
    name: '均线 MA',
    look: 'MA5 是含当天在内的 5 日平均收盘价。MA10、20、60 分别取对应天数。',
    check: '先看均线往哪边走，再看收盘落在哪侧。周期越长，线越平滑，转向也越慢。',
    drill: '找一段价格反弹的走势。收盘站上均线时，均线也开始向上了吗？',
    reading: ({ ma, prices, sessions }, i, { averages }) => {
      const n = averages.includes(20) ? 20 : averages[0] ?? 20
      const price = ma.find((m) => m.n === n)?.values[i]
      return `${sessions[i].forming ? '现价' : '收盘'} ${value(prices[i])} · MA${n} ${value(price ?? null)}`
    },
  },
  VOL: {
    name: '成交量与量比',
    look: '每根柱代表当天成交手数。量比用当天成交量除以前 5 日均量，图中 MA5 量线则含当天。',
    check: '量比大于 1 表示比此前平均更活跃。收盘不低于开盘时量柱为红色，收低则为绿色。',
    drill: '找一根明显放量的 K 线，收盘靠近当天最高价，还是留下了长上影？',
    reading: ({ sessions, volume, vol5 }, i) => {
      if (sessions[i].forming) return volume[i] === null ? '暂无竞价量' :
        `累计量为前 5 日全天均量的 ${value(sessions[i].volumeRatio)} 倍`
      const avg = vol5[i]
      const ratio = avg && volume[i] != null ? value(volume[i] / avg) + ' 倍' : '—'
      return `量比 ${value(sessions[i].volumeRatio)} · 当日量为 MA5 的 ${ratio}`
    },
  },
  MARKET: {
    name: '大盘成交额',
    look: '每根柱表示沪深两市当日合计成交额，以人民币计，不含北交所。红绿跟随上证综指相对前收的涨跌。',
    check: 'MA5 是含当天的 5 日平均成交额。市场环境里的倍数用当天成交额除以前 5 日均值。',
    drill: '找一天标的成交量高过均量线，看看沪深成交额是否也高过自己的 MA5。',
    reading: ({ marketAmount, market5 }, i) => {
      const day = Math.min(i, marketAmount.length - 1)
      return `${day < i ? '昨日' : ''}沪深 ${formatAmount(marketAmount[day])} · MA5 ${formatAmount(market5[day])}`
    },
  },
  MACD: {
    name: 'MACD',
    look: '12 日指数均线减去 26 日指数均线得 DIF。再取 DIF 的 9 日指数均线得 DEA。',
    check: '柱值为两线之差的两倍。红柱缩短时，DIF 从上方靠近 DEA。横盘时两线易反复交叉。',
    drill: '找一段价格仍在抬高的走势。红柱也在变长吗？对照两条线的间距。',
    reading: ({ dif, dea, macd }, i) =>
      `DIF ${value(dif[i])} · DEA ${value(dea[i])} · 柱 ${value(macd[i])}`,
  },
  RSI: {
    name: 'RSI',
    look: '相对强弱指数用 14 日平滑法比较收盘价上涨和下跌的幅度。高于 50 时上涨力量占优。',
    check: '70 和 30 是常用的超买、超卖参考线。趋势很强时，读数可以长时间留在极端区域。',
    drill: '找 RSI 靠近 70 或 30 的位置。价格继续原来的方向走了几天？',
    reading: ({ rsi }, i) => {
      const v = rsi[i]
      if (v === null) return 'RSI(14) —'
      // Use chart precision so 70.00 never appears next to “高于 70”.
      const shown = Number(value(v))
      const range = shown > 70 ? '高于 70' : shown < 30 ? '低于 30' : '在 30 至 70 之间'
      return `RSI(14) ${value(v)} · ${range}`
    },
  },
  benchmark: {
    name: '大盘对照',
    look: '指数虚线从标的首日收盘价出发，按指数的累计涨跌幅绘制。',
    check: '收盘高于虚线，说明从首日算起表现较强。即使两者都跌，跌得少的一方也会在上面。',
    drill: '找一段大盘下行的走势。标的与虚线之间的差距是在扩大，还是缩小？',
    reading: ({ prices, market }, i, { benchmark = 'sh' }) => {
      const day = Math.min(i, market.length - 1)
      const index = (market[day][benchmark] / market[0][benchmark]) * 100
      return `${day < i ? '首日至昨日' : '首日以来'} · 标的 ${percent((prices[day] / prices[0] - 1) * 100)} · ${benchmark === 'sh' ? '上证' : '深成'} ${percent(index - 100)}`
    },
  },
  quote: {
    name: '振幅与近 5 日',
    look: '振幅是当日最高与最低价之差占昨收的比例。近 5 日比较本日收盘和 5 个交易日前的收盘。',
    check: '振幅只体现日内波动范围。即使收盘与昨收接近，盘中也可能有很大的起伏。',
    drill: '找一天振幅大、收盘涨跌小的行情。对比前 5 日，它处在什么位置？',
    reading: ({ sessions }, i) => {
      const { amplitude, fiveDay } = sessions[i]
      return `振幅 ${value(amplitude)}% · 近 5 日 ${percent(fiveDay)}`
    },
  },
  limitUp: {
    name: '涨停标记',
    look: '按个股所属板块和交易日估算涨幅上限。只标收盘仍在最高价、涨幅接近上限的日子，指数不标。',
    check: '后复权价格难以精确还原实际涨停价，标记可能有误差。仅凭日线也看不出排队能否成交。',
    drill: '对照有标记的 K 线与前一天，开盘到收盘走了多远？成交量有什么变化？',
    reading: ({ sessions }, i) => {
      const { percent: change, limitUp, forming } = sessions[i]
      if (forming) return `盘中 ${percent(change)} · 收盘后再判断涨停`
      return `当日 ${percent(change)} · ${limitUp ? '估算收盘涨停' : '无涨停标记'}`
    },
  },
}
