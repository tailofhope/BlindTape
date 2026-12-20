import openings from './data/lotPrices.json' with { type: 'json' }
import { type Playback, validateTicks } from './intraday.ts'

const openFen = openings as Record<string, Record<string, number>>
export const startingCash = 1_000_000
export const sharesPerLot = 100

function priceFen(symbol: string, date: string, opening: number, price: number) {
  const unadjusted = openFen[symbol]?.[date]
  if (!unadjusted || !opening) throw Error('缺少当日原始开盘价')
  return Math.round(price / opening * unadjusted)
}

/** Convert an already revealed adjusted price to the original yuan per share. */
export function rawPrice(symbol: string, date: string, opening: number, price: number) {
  return priceFen(symbol, date, opening, price) / 100
}

const amount = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero',
})
export const money = (yuan: number) => amount.format(yuan) + ' 元'

export type LotAccount = {
  lots: number
  sellable: number
  maxBuy: number
  price: number
  cash: number
  average: number
  realized: number
  unrealized: number
  profit: number
  adjustment: number
  exposure: number
  entryDay: number
}

type Receipt = {
  action: 'buy' | 'sell'
  tick: number
  lots: number
  yuan: number
  change?: number
  profit?: number
}

// One shared ledger for playback, restored drafts and settlement. The only
// unadjusted observation it needs is the opening auction price, in fen.
export function lotSession(
  symbol: string, date: string, day: number, previous: number,
  path: { prices: number[]; volumes: number[] }, live: Playback, prior?: LotAccount,
) {
  validateTicks(live, path.volumes)
  // For a 100-share training lot, price in fen per share equals yuan per lot.
  const perLot = (adjusted: number) => priceFen(symbol, date, path.prices[0], adjusted)
  const current = perLot(path.prices[live.tick])
  let lots = prior?.lots ?? 0
  let sellable = lots
  let entryDay = prior?.entryDay ?? 0
  // Keep an overnight holding neutral to a change in the adjustment factor.
  // Only yesterday's already revealed close and today's opening scale are used.
  const credit = prior && lots ? (Math.round(prior.price * 100) - perLot(previous)) * lots : 0
  let cash = (prior?.cash ?? startingCash) + credit
  let basis = (prior?.average ?? 0) * sharesPerLot * lots - credit
  const receipts: Receipt[] = []
  for (const { action, tick, lots: count } of live.fills) {
    if (count === undefined || !Number.isSafeInteger(count) || count < 1) throw Error('手数须为正整数')
    const unit = perLot(path.prices[tick])
    const total = count * unit
    const receipt: Receipt = { action, tick, lots: count, yuan: unit / sharesPerLot }
    if (action === 'buy') {
      if (total > cash) throw Error('可用资金不足')
      if (!lots) entryDay = day
      cash -= total
      basis += total
      lots += count
    } else {
      if (count > sellable) throw Error('超过可卖手数')
      const soldCost = count === lots ? basis : basis * count / lots
      receipt.profit = total - soldCost
      receipt.change = receipt.profit / soldCost * 100
      cash += total
      basis -= soldCost
      sellable -= count
      lots -= count
      if (!lots) entryDay = 0
    }
    receipts.push(receipt)
  }
  const stock = lots * current
  const profit = cash + stock - startingCash
  const unrealized = stock - basis
  const account: LotAccount = {
    lots, sellable, entryDay, cash, maxBuy: Math.floor(cash / current), price: current / sharesPerLot,
    average: lots ? basis / (sharesPerLot * lots) : 0, profit, unrealized, realized: profit - unrealized,
    adjustment: (prior?.adjustment ?? 0) + credit, exposure: stock / (cash + stock) * 100,
  }
  return {
    account, receipts, change: profit / startingCash * 100,
    floating: lots ? unrealized / basis * 100 : undefined,
  }
}
