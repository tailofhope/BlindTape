import { strict as assert } from 'node:assert'
import fiveMinute from '../src/data/intraday.json' with { type: 'json' }
import oneMinute from '../src/data/oneMinute.json' with { type: 'json' }
import extremes from '../src/data/intradayExtremes.json' with { type: 'json' }
import opens from '../src/data/lotPrices.json' with { type: 'json' }

const signed = (price, base) => (price > base ? '+' : '') + ((price / base - 1) * 100).toFixed(2) + '%'
const timeAt = (tick, interval) => {
  const elapsed = tick * interval
  const time = elapsed <= 120 ? 570 + elapsed : 780 + elapsed - 120
  return [Math.floor(time / 60), time % 60].map(n => String(n).padStart(2, '0')).join(':')
}
const fillsOf = day => day.fills.map(({ action, tick, lots }) => ({ action, tick, lots }))
const yuanScale = (tape, index) => opens[tape.symbol][tape.bars[index][0]] / 100 / tape.bars[index][1]

// Independently decode the expected prints and integer share counts.
function sessionsOf(tape) {
  const { symbol } = tape
  return tape.bars.slice(60, 70).map(([date, open]) => {
    const opening = opens[symbol][date]
    const auction = fiveMinute[symbol][date][2]
    const minute = oneMinute[symbol]?.[date]
    assert.ok(minute, 'Expected one-minute coverage for ' + symbol + ' ' + date)
    const points = minute[1].split(' ').map(point => point.split(':').map(Number))
    assert.equal(points.length, 240)
    const fen = [opening, ...points.map(([diff]) => opening + diff)]
    return {
      interval: 1, auction: minute[0] || auction, shares: points.map(([, volume]) => volume),
      prices: fen.map(p => p / opening * open), fen,
    }
  })
}

export async function testLive(browser, url, bank) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  const issues = []
  page.setDefaultTimeout(5000)
  page.on('pageerror', e => issues.push(e.message))
  await page.route(/^https?:/, route => {
    issues.push('Unexpected external request')
    return route.abort()
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('blind-tape.v1')))
  const plan = page.locator('.day-plan')
  const enter = () => plan.getByRole('button', { name: '进入次日分时', exact: true }).click()
  const panel = page.locator('.live-panel')
  const size = panel.getByLabel('交易手数')
  const badge = day => page.locator('.chart-card [data-trade][data-day="' + day + '"]')
  const clock = panel.locator('.live-time')
  const chart = panel.locator('.live-chart')
  const candles = page.locator('.chart-card>.plot .candle')
  const market = () => page.locator('.chart-card .market-strip b,.chart-card .sub-legend[data-study=MARKET] b').allTextContents()
  const volumeBar = page.locator('.chart-card rect[data-forming-volume]')
  const headline = page.locator('.chart-card .quote-close strong')
  const latest = page.locator('.chart-card .last-price')
  const step = () => click('快进 1 分钟')
  // Restore an already revealed position to check the lunch boundary
  // without spending two real minutes waiting on the playback timer.
  const restoreAt = async tick => {
    await page.evaluate(value => {
      const profile = JSON.parse(localStorage.getItem('blind-tape.v1'))
      profile.training.walk.live.tick = value
      localStorage.setItem('blind-tape.v1', JSON.stringify(profile))
    }, tick)
    await page.reload()
  }
  const close = () => click('到收盘')
  const next = () => click('下一交易日')
  try {
    await page.goto(url)
    await plan.waitFor()
    assert.equal(await button('逐日推演').getAttribute('aria-pressed'), 'true')
    const profile = await state()
    let tape = bank.find(t => t.id === profile.training.id)
    assert.ok(tape && tape.kind === 'stock')
    assert.ok(!profile.revealed?.includes(tape.id), 'daily planning has not exposed the opening print')
    let sessions = sessionsOf(tape)
    assert.ok(sessions.slice(0, 5).every(s => s.interval === 1))
    assert.ok(sessions[0].auction > 0)
    const fen = (day, tick) => sessions[day].fen[tick]
    let priorMarket
    const checkDaily = async (visible, forming = false) => {
      await candles.nth(59 + visible).waitFor({ state: 'attached' })
      const text = await page.locator('body').innerText()
      assert.ok(!text.includes(tape.name) && !text.includes(tape.symbol) && !text.includes(tape.theme))
      assert.ok(!/20\d\d[-/]\d\d[-/]\d\d/.test(text))
      assert.equal(await candles.count(), 60 + visible)
      assert.equal(await page.locator('.chart-card .candle[data-forming]').count(), Number(forming))
      if (forming) assert.notEqual(await candles.last().getAttribute('data-forming'), null)
      assert.equal(await page.locator('.date-line,.walk-size,.forecast-panel,.opening-panel,.feedback-open-mark').count(), 0)
      const { training } = await state()
      assert.equal(training.id, tape.id)
      return training.walk
    }
    const checkPlan = async (completed, holding = false) => {
      await plan.waitFor()
      const draft = await checkDaily(completed)
      priorMarket = await market()
      assert.equal(draft?.decisions.length ?? 0, completed)
      assert.equal(draft?.live, undefined)
      assert.equal(await page.locator('.live-panel,.live-chart,.live-time,.opening-context').count(), 0)
      assert.ok(await button('进入次日分时').isEnabled())
      assert.ok(await button(holding ? '持有一天' : '观望一天').isEnabled())
      assert.equal(await plan.getByRole('button', { name: /^看空/ }).count(), holding ? 0 : 1)
      assert.equal(await plan.getByRole('button', { name: /^(买入|卖出|播放|暂停)$/ }).count(), 0)
    }
    const check = async (day, tick, fills = []) => {
      const session = sessions[day]
      const { interval } = session
      const time = timeAt(tick, interval)
      const closed = tick * interval === 240
      await clock.filter({ hasText: time }).waitFor()
      await chart.locator('.live-line').waitFor({ state: 'attached' })
      assert.equal(await chart.getAttribute('data-interval'), String(interval))
      assert.equal(await plan.count(), 0)
      const draft = await checkDaily(day + 1, !closed)
      const actual = (fen(day, tick) / 100).toFixed(2)
      assert.equal(await panel.locator('.live-price').innerText(), actual)
      assert.equal(await headline.innerText(), actual)
      assert.equal(await latest.textContent(), actual)
      assert.doesNotMatch(await page.locator('.chart-card').innerText(), /折算价|首日收盘 = 100/)
      const shares = tick ? session.shares.slice(0, tick).reduce((a, b) => a + b, 0) : session.auction
      const pending = !tick && !shares
      const cumulative = await panel.locator('.live-volume').innerText()
      const turnover = await panel.locator('.live-turnover').innerText()
      if (closed) {
        const dailyLots = tape.bars[60 + day][5]
        assert.equal(cumulative, dailyLots >= 1e4
          ? (dailyLots / 1e4).toFixed(dailyLots < 1e5 ? 2 : 1) + ' 万手' : dailyLots.toLocaleString('zh-CN') + ' 手')
        assert.match(turnover, /^\d+\.\d{2}%$/)
      } else if (pending) {
        assert.equal(cumulative, '—')
        assert.equal(turnover, '—')
      } else {
        assert.equal(cumulative, shares >= 1e6 ? (shares / 1e6).toFixed(2) + ' 万手' : (shares / 100).toLocaleString('zh-CN') + ' 手')
        assert.match(turnover, /^\d+\.\d{2}%$/)
      }
      const index = 60 + day
      const [open, previous, high, low, volume, ratio] = await page.locator('.chart-card .quote-pairs b').allTextContents()
      const average = tape.bars.slice(index - 5, index).reduce((sum, bar) => sum + bar[5], 0) / 5
      const lots = closed ? tape.bars[index][5] : (shares ?? 0) / 100
      assert.equal(ratio, pending ? '—' : (lots / average).toFixed(2) + (closed ? '' : ' 倍'))
      assert.equal(await volumeBar.count(), Number(!closed && !pending))
      assert.equal(volume, await page.locator('.chart-card .sub-legend[data-study=VOL] b').first().innerText())
      assert.equal(volume, cumulative)
      if (!closed) {
        const reference = await page.locator('.chart-card .walk-reference').innerText()
        assert.ok(reference.includes(time) && reference.includes('盘中'))
        assert.deepEqual(await market(), priorMarket, 'market amounts and capitalization remain at the last completed close')
        if (shares) assert.equal(Number(await volumeBar.getAttribute('data-volume')), shares / 100)

        // Minute prices affect the range immediately. A five-minute wick
        // can only be used when its entire interval has elapsed.
        const range = session.fen.slice(0, tick + 1)
        const updates = extremes[tape.symbol]?.[tape.bars[index][0]] ?? {}
        for (const [at, value] of Object.entries(updates)) if (Math.abs(at) * 5 <= tick * interval) range.push(value)
        assert.equal(open, (range[0] / 100).toFixed(2))
        assert.equal(previous, (tape.bars[index - 1][4] * yuanScale(tape, index)).toFixed(2))
        assert.equal(high, (Math.max(...range) / 100).toFixed(2))
        assert.equal(low, (Math.min(...range) / 100).toFixed(2))
      }
      if (fills.length) {
        const actions = new Set(fills.map(f => f.action))
        assert.equal(await badge(day + 1).getAttribute('data-code'), actions.size > 1 ? 'T' : actions.has('buy') ? 'B' : 'S')
        const title = await badge(day + 1).getAttribute('aria-label')
        for (const fill of fills) {
          assert.ok(title.includes(timeAt(fill.tick, interval)) && title.includes(fill.lots + ' 手'))
          assert.ok(title.includes((fen(day, fill.tick) / 100).toFixed(2) + ' 元/股'))
        }
      } else assert.equal(await badge(day + 1).count(), 0)
      assert.equal(await panel.getByLabel(/仓位|可用现金比例|卖出持仓比例|预期开盘涨跌幅/).count(), 0)
      assert.doesNotMatch(await panel.innerText(), /可用现金比例|卖出持仓比例|预期开盘|止盈幅度|止损幅度/)
      assert.equal(await chart.locator('.live-line').evaluate(el => el.points.numberOfItems), tick + 1)
      assert.equal(await chart.locator('.live-volume-bar').count(), tick)
      const label = await chart.locator('svg').first().getAttribute('aria-label')
      assert.ok(label.startsWith(time) && label.includes(signed(session.prices[tick], tape.bars[59 + day][4])))
      if (tick) assert.ok(label.includes((session.shares[tick - 1] / 100).toLocaleString('zh-CN') + ' 手'))
      assert.equal(await chart.locator('[data-live-trade]').count(), fills.length)
      for (const fill of fills) {
        const mark = chart.locator('[data-live-trade=' + fill.action + '][data-tick="' + fill.tick + '"]')
        assert.equal(await mark.count(), 1)
        assert.equal(await mark.getAttribute('data-code'), fill.action === 'buy' ? 'B' : 'S')
        const description = await mark.getAttribute('aria-label')
        assert.ok(description.startsWith(timeAt(fill.tick, interval)) && description.includes(fill.lots + ' 手'))
        assert.ok(description.includes((fen(day, fill.tick) / 100).toFixed(2) + ' 元/股'))
      }
      const count = draft?.decisions.length ?? 0
      assert.ok(count === day || (closed && count === day + 1))
      if (count > day) {
        assert.equal(draft.decisions[day].interval ?? 5, interval)
        assert.deepEqual(fillsOf(draft.decisions[day]), fills)
      } else if (tick || draft?.live) {
        assert.equal(draft.live.interval ?? 5, interval)
        assert.equal(draft.live.tick, tick)
        assert.deepEqual(fillsOf(draft.live), fills)
      }
      if (closed) {
        await button(day + 1 === draft.total ? '查看复盘' : '下一交易日').waitFor()
        assert.equal(await panel.getByRole('button', { name: /^(买入|卖出|播放|暂停)$/, disabled: false }).count(), 0)
      } else {
        assert.ok(await button('播放').isEnabled())
      }
    }

    await checkPlan(0)
    assert.match(await plan.innerText(), /模拟本金 100 万元/)
    assert.equal(await button('5 日').getAttribute('aria-pressed'), 'true')
    assert.ok(await button('10 日').isEnabled())
    const rationale = '观察开盘后能否守住昨日高点'
    await plan.getByLabel('决策依据').fill(rationale)
    await page.reload()
    await checkPlan(0)
    assert.equal(await plan.getByLabel('决策依据').inputValue(), rationale)
    await page.locator('.chart-card .sub-legend').first().waitFor()
    if (process.env.BLINDTAPE_SNAPSHOTS) {
      await page.screenshot({ path: 'test-results/live-plan-1360.png', fullPage: true })
    }
    await page.keyboard.press('ArrowLeft')
    assert.equal(await page.locator('.quote-strip').getAttribute('data-session'), '58')
    await enter()
    await check(0, 0)
    assert.ok((await state()).revealed.includes(tape.id))
    assert.ok(await button('卖出').isDisabled())
    assert.ok(await button('买入').isEnabled())
    await size.fill('0')
    assert.ok(await button('买入').isDisabled())
    await size.fill('1.5')
    assert.ok(await button('买入').isDisabled())
    await panel.locator('.live-max-buy').click()
    assert.equal(await size.inputValue(), String(Math.floor(1e6 / fen(0, 0))))
    await click('增加一手')
    assert.ok(await button('买入').isDisabled())
    await size.fill('1')
    await click('增加一手')
    assert.equal(await size.inputValue(), '2')
    // Use the actual playback timer. Trading must not pause it or queue an order for another bar.
    const started = Date.now()
    await click('播放')
    await clock.filter({ hasText: '09:31' }).waitFor()
    assert.ok(Date.now() - started >= 750, 'default playback should take a second per minute')
    const frames = await chart.evaluate(async el => {
      const result = []
      for (let i = 0; i < 5; i++) {
        await new Promise(requestAnimationFrame)
        result.push([el.querySelector('.live-latest').cx.baseVal.value, el.querySelector('.live-volume-bar').height.baseVal.value])
      }
      return result
    })
    assert.ok(frames[4][0] > frames[0][0] && frames[4][1] > frames[0][1], 'line and volume advance between ticks')
    await click('买入')
    await click('暂停')
    const first = [{ action: 'buy', tick: 1, lots: 2 }]
    await check(0, 1, first)
    const firstWick = await candles.last().locator('path').getAttribute('d')
    const firstVolume = Number(await volumeBar.getAttribute('height'))
    assert.ok(await button('卖出').isDisabled())
    assert.ok(await button('买入').isDisabled())
    await step()
    await click('减少一手')
    assert.ok(await button('卖出').isDisabled())
    await click('买入')
    first.push({ action: 'buy', tick: 2, lots: 1 })
    await check(0, 2, first)
    assert.ok(Number(await volumeBar.getAttribute('height')) > firstVolume)
    assert.match(await panel.locator('.live-summary').innerText(), /持仓 3 手/)
    await page.reload()
    await check(0, 2, first)
    for (let i = 3; i <= 5; i++) {
      await step()
      await check(0, i, first)
    }
    assert.notEqual(await candles.last().locator('path').getAttribute('d'), firstWick)
    await restoreAt(119)
    await check(0, 119, first)
    await step()
    await check(0, 120, first)
    assert.equal(await clock.innerText(), '11:30')
    await step()
    await check(0, 121, first)
    assert.equal(await clock.innerText(), '13:01')
    for (const [width, height] of [[1360, 850], [900, 700], [320, 700]]) {
      await page.setViewportSize({ width, height })
      await page.mouse.move(0, 0)
      await page.waitForFunction(() => {
        const plot = document.querySelector('.live-chart')
        return plot && Math.abs(plot.querySelector('svg')?.viewBox.baseVal.width - plot.clientWidth) < 1
      })
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), 'live overflow at ' + width)
      assert.ok(await panel.locator('.live-quote').evaluate(el => el.clientHeight < 44), 'price and yuan must stay on one line at ' + width)
      if (width > 855) {
        assert.ok(await panel.evaluate(el => el.scrollHeight <= el.clientHeight + 1), 'vertical overflow at ' + width)
        const left = await page.locator('.chart-card').boundingBox()
        const right = await panel.boundingBox()
        assert.ok(left.x + left.width <= right.x && Math.abs(left.y - right.y) <= 2)
      }
      if (process.env.BLINDTAPE_SNAPSHOTS) {
        await page.screenshot({ path: 'test-results/live-' + width + '.png', fullPage: true })
      }
    }
    await page.setViewportSize({ width: 1360, height: 850 })
    await click('播放')
    await click('方向预测')
    await page.getByLabel('判断理由').fill('分时之外的草稿')
    await click('逐日推演')
    await check(0, 121, first)
    await click('播放')
    await page.reload()
    await check(0, 121, first)
    await page.waitForTimeout(1100)
    await check(0, 121, first)
    assert.ok(await button('卖出').isDisabled())
    await restoreAt(239)
    await check(0, 239, first)
    await step()
    await check(0, 240, first)
    await page.reload()
    await check(0, 240, first)

    await next()
    await checkPlan(1, true)
    await click('方向预测')
    await click('逐日推演')
    await page.reload()
    await checkPlan(1, true)
    await plan.locator('.walk-log>summary').click()
    assert.ok((await plan.locator('.live-journal p').first().innerText()).includes(rationale))
    await plan.locator('.walk-log>summary').click()
    await enter()
    await check(1, 0)
    assert.ok(await button('卖出').isEnabled())
    await step()
    await click('卖出')
    const second = [{ action: 'sell', tick: 1, lots: 1 }]
    await check(1, 1, second)
    const avg = (2 * fen(0, 1) + fen(0, 2)) / 3
    const sale = signed(fen(1, 1), avg)
    assert.ok((await panel.innerText()).includes(sale), 'sale percentage must use the actual entry and exit ticks')
    assert.ok(await button('卖出').isDisabled())
    await step()
    await click('买入')
    second.push({ action: 'buy', tick: 2, lots: 1 })
    await check(1, 2, second)
    assert.ok(await button('卖出').isDisabled())
    await step()
    await panel.locator('.live-max-sell').click()
    assert.equal(await size.inputValue(), '2', 'buying again does not lock the unsold overnight lots')
    await click('卖出')
    second.push({ action: 'sell', tick: 3, lots: 2 })
    await check(1, 3, second)
    await step()
    assert.ok(await button('卖出').isDisabled(), 'only newly purchased lot remains')
    await restoreAt(140)
    await check(1, 140, second)
    if (process.env.BLINDTAPE_SNAPSHOTS) {
      await page.mouse.move(0, 0)
      await page.screenshot({ path: 'test-results/live-both.png', fullPage: true })
    }
    await close()
    await check(1, 240, second)

    await next()
    await checkPlan(2, true)
    await enter()
    await check(2, 0)
    await click('卖出')
    const third = [{ action: 'sell', tick: 0, lots: 1 }]
    await check(2, 0, third)
    assert.ok((await panel.innerText()).includes(signed(fen(2, 0), (avg * 2 + fen(1, 2)) / 3)))
    await close()
    await check(2, 240, third)
    for (const day of [3, 4]) {
      await next()
      await checkPlan(day)
      await enter()
      await check(day, 0)
      assert.ok(await button('卖出').isDisabled())
      await close()
      await check(day, 240)
    }
    await click('查看复盘')
    await page.getByText('5 日推演复盘').first().waitFor()
    assert.equal(await candles.count(), 65)
    const result = await page.locator('.walk-result').innerText()
    const profit = fen(1, 1) + fen(1, 3) * 2 + fen(2, 0) - (fen(0, 1) * 2 + fen(0, 2) + fen(1, 2))
    assert.ok(result.includes(signed(1e6 + profit, 1e6)))
    assert.ok(result.includes(profit.toLocaleString('zh-CN', { minimumFractionDigits: 2, signDisplay: 'exceptZero' }) + ' 元'))
    assert.deepEqual(await Promise.all([1, 2, 3].map(day => badge(day).getAttribute('data-code'))), ['B', 'T', 'S'])
    if (process.env.BLINDTAPE_SNAPSHOTS) {
      await page.screenshot({ path: 'test-results/live-result.png', fullPage: true })
    }
    const saved = await state()
    assert.equal(saved.training.id, tape.id)
    assert.equal(saved.entries.length, 0)
    assert.equal(saved.walks.length, 1)
    const round = saved.walks[0]
    assert.equal(round.caseId, tape.id)
    assert.equal(round.total, 5)
    assert.deepEqual(round.decisions.map(fillsOf), [first, second, third, [], []])
    assert.ok(round.decisions.every(d => d.interval === 1))
    assert.ok(round.decisions.every(d => !d.size && !d.forecast && !d.feedback))
    assert.equal(round.decisions[0].note, rationale)
    assert.ok((await page.locator('.live-journal p').first().innerText()).includes(rationale))
    const journal = page.locator('.live-journal')
    assert.match(await journal.first().innerText(), /09:31.*09:32/s)
    assert.equal(await journal.locator('.live-chart').count(), 0, 'collapsed charts should load on demand')
    await journal.nth(1).locator('summary').click()
    const replay = journal.nth(1).locator('.live-chart')
    await replay.locator('svg').waitFor()
    assert.equal(await replay.getAttribute('data-interval'), '1')
    assert.equal(await replay.locator('.live-volume-bar').count(), 240)
    assert.equal(await replay.locator('[data-live-trade]').count(), 3)
    await page.reload()
    await page.getByText('5 日推演复盘').first().waitFor()
    assert.equal((await state()).walks.length, 1)
    await click('成长分析')
    await page.getByText('分时成交回看').first().waitFor()
    assert.equal(await page.locator('.walk-fill-row').count(), 6)
    assert.ok((await page.locator('.walk-fill-row').allTextContents()).some(text => text.includes('09:31')))
    await click('盘感训练')
    await click('下一题')
    await plan.waitFor()
    const secondId = (await state()).training.id
    assert.notEqual(secondId, tape.id)
    tape = bank.find(t => t.id === secondId)
    assert.ok(tape && tape.kind === 'stock')
    sessions = sessionsOf(tape)
    await checkPlan(0)
    await click('10 日')
    await page.reload()
    await checkPlan(0)
    assert.equal(await button('10 日').getAttribute('aria-pressed'), 'true')
    const skipDay = async (day, holding) => {
      await click(holding ? '持有一天' : '观望一天')
      await candles.nth(60 + day).waitFor({ state: 'attached' })
      if (await panel.count()) {
        await check(day, 240 / sessions[day].interval)
        await next()
      }
      await checkPlan(day + 1, holding)
      const skipped = (await state()).training.walk.decisions[day]
      assert.equal(skipped.action, holding ? 'hold' : 'watch')
      assert.equal(skipped.interval ?? 5, sessions[day].interval)
      assert.deepEqual(skipped.fills, [])
      assert.ok((await state()).revealed.includes(tape.id))
    }
    await plan.getByLabel('决策依据').fill('暂无机会')
    await skipDay(0, false)
    assert.equal((await state()).training.walk.decisions[0].note, '暂无机会')
    await enter()
    await check(1, 0)
    const atOpen = [{ action: 'buy', tick: 0, lots: 1 }]
    await click('买入')
    await page.getByLabel('播放速度').selectOption('4')
    await click('播放')
    await page.waitForFunction(() => document.querySelectorAll('.live-volume-bar').length >= 2)
    await click('暂停')
    const resumed = (await state()).training
    assert.equal(resumed.id, secondId)
    assert.equal(resumed.walk.total, 10)
    await check(1, resumed.walk.live.tick, atOpen)
    await close()
    await check(1, 240 / sessions[1].interval, atOpen)
    await next()
    await checkPlan(2, true)
    await skipDay(2, true)
    await click('方向预测')
    assert.equal(await page.getByLabel('判断理由').inputValue(), '分时之外的草稿')
    // Restore the old all-in draft that exposed the mixed price scales.
    // Its previous close read 81.01 points while the current quote read 40.45 yuan.
    await click('逐日推演')
    const sample = bank.find(t => t.symbol === '688050' && t.bars[59][0] === '2026-07-17')
    await page.evaluate(id => {
      const profile = JSON.parse(localStorage.getItem('blind-tape.v1'))
      profile.training = { id, seen: [id], mode: 'all', draft: profile.training.draft, walk: {
        total: 5, note: '', stop: '', take: '', decisions: [
          { action: 'buy', note: '', fills: [{ action: 'buy', tick: 1 }] },
          { action: 'sell', note: '', fills: [{ action: 'sell', tick: 2 }] },
          { action: 'watch', note: '', fills: [] },
        ], live: { tick: 9, fills: [] },
      } }
      localStorage.setItem('blind-tape.v1', JSON.stringify(profile))
    }, sample.id)
    await page.reload()
    await clock.filter({ hasText: '10:15' }).waitFor()
    await latest.waitFor()
    assert.equal(await chart.getAttribute('data-interval'), '5')
    assert.equal(await chart.locator('.live-volume-bar').count(), 9)
    assert.ok((await badge(1).getAttribute('aria-label')).includes('09:35'))
    assert.ok((await badge(2).getAttribute('aria-label')).includes('09:40'))
    assert.equal(await headline.innerText(), '40.45')
    assert.equal(await latest.textContent(), '40.45')
    assert.equal(await panel.locator('.live-price').innerText(), '40.45')
    assert.equal(await page.locator('.quote-pairs>div:first-child b').last().innerText(), '41.00')
    assert.equal(await page.locator('.quote-close b').last().innerText(), '-1.34%')
    assert.equal(await page.locator('.quote-close b').first().innerText(), '-0.55')
    assert.equal(await candles.count(), 64)
    assert.notEqual(await candles.last().getAttribute('data-forming'), null)
    assert.equal(await page.locator('.chart-card .feedback-open-mark').count(), 0)
    await page.keyboard.press('ArrowLeft')
    assert.equal(await headline.innerText(), '41.00', 'pinning yesterday shows its close')
    await click('回到最新')
    assert.equal(await headline.innerText(), '40.45')
    await click('MA5 说明')
    const priorFour = sample.bars.slice(59, 63).reduce((sum, bar) => sum + bar[4], 0)
    const ma5 = ((priorFour * yuanScale(sample, 63) + 40.45) / 5).toFixed(2)
    assert.ok((await page.locator('.study-reading').innerText()).includes('现价 40.45 · MA5 ' + ma5))
    await click('关闭图解')
    await click('放大图表')
    assert.equal(await page.locator('dialog .quote-close strong').innerText(), '40.45')
    await page.locator('dialog .modal-head .icon').click()
    await click('快进 5 分钟')
    await clock.filter({ hasText: '10:20' }).waitFor()
    assert.equal(await headline.innerText(), await panel.locator('.live-price').innerText())
    assert.equal(await page.locator('.quote-pairs>div:first-child b').last().innerText(), '41.00')
    // Revisit the same 10:15 print on the new clock with lot-based orders.
    await page.evaluate(() => {
      const profile = JSON.parse(localStorage.getItem('blind-tape.v1'))
      const walk = profile.training.walk
      walk.live = { interval: 1, tick: 45, fills: [] }
      for (const day of walk.decisions) {
        day.interval = 1
        for (const fill of day.fills) {
          fill.tick *= 5
          fill.lots = 1
        }
      }
      localStorage.setItem('blind-tape.v1', JSON.stringify(profile))
    })
    await page.reload()
    await clock.filter({ hasText: '10:15' }).waitFor()
    assert.equal(await chart.getAttribute('data-interval'), '1')
    assert.equal(await chart.locator('.live-volume-bar').count(), 45)
    assert.equal(await headline.innerText(), '40.45')
    assert.equal(await panel.locator('.live-price').innerText(), '40.45')
    if (process.env.BLINDTAPE_SNAPSHOTS) {
      const box = await page.locator('.workspace').boundingBox()
      await page.screenshot({ path: 'test-results/live-price.png', clip: box })
    }
    assert.deepEqual(issues, [])
    console.log('PASS daily planning, minute orders, lunch, T+1, restoration, five-day settlement and legacy five-minute replay')
  } finally {
    await page.close()
  }
}
