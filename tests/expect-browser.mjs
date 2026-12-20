import { strict as assert } from 'node:assert'

export async function testExpectation(browser, url, bank) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  const issues = []
  page.setDefaultTimeout(5000)
  page.on('pageerror', (e) => issues.push(e.message))
  await page.route(/^https?:/, (route) => {
    issues.push('Unexpected external request')
    return route.abort()
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('blind-tape.v1')))
  const see = (s) => page.getByText(s).first().waitFor()
  const observe = '查看次日开盘'
  const reveal = '揭晓收盘'
  const reason = page.getByLabel('选择理由')
  const note = page.getByLabel('决策依据')
  const chooseOrder = async (name) => {
    await click(name)
    await page.locator('.walk-submit .primary').click()
  }
  const signed = (price, base) => (price > base ? '+' : '') + ((price / base - 1) * 100).toFixed(2) + '%'
  const layout = async (stage) => {
    for (const width of [1360, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 700 : 850 })
      await page.mouse.move(0, 0)
      await page.waitForTimeout(100)
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), 'overflow ' + stage + ' at ' + width)
      if (process.env.BLINDTAPE_SNAPSHOTS) {
        await page.screenshot({ path: 'test-results/expect-' + stage + '-' + width + '.png', fullPage: true })
      }
    }
    await page.setViewportSize({ width: 1360, height: 850 })
    // ResizeObserver restores the full-width indicator legends on the next layout.
    if (stage === 'plan') await page.locator('.chart-card .sub-legend').filter({ hasText: '沪市' }).waitFor()
  }
  try {
    await page.goto(url)
    // Older daily-only tapes still support optional opening observations.
    await page.locator('.walk-panel').waitFor()
    await page.evaluate(id => {
      const p = JSON.parse(localStorage.getItem('blind-tape.v1'))
      p.training = { id, mode: 'all', seen: [id], draft: p.training.draft }
      delete p.sessions.predict
      p.training.walk = { total: 5, decisions: [], note: '', stop: '', take: '' }
      localStorage.setItem('blind-tape.v1', JSON.stringify(p))
    }, bank[0].id)
    await page.reload()
    await button(observe).waitFor()
    const modes = page.getByRole('group', { name: '训练方式' }).getByRole('button')
    assert.deepEqual(await modes.allTextContents(), ['逐日推演', '审美训练', '方向预测'])
    assert.equal(await button('逐日推演').getAttribute('aria-pressed'), 'true')
    const profile = await state()
    const tape = bank.find((e) => e.id === profile.training.id)
    assert.ok(tape && tape.kind === 'stock')
    const bars = tape.bars.slice(60, 65)
    const choices = ['参与', '等待', '放弃', '参与', '放弃']
    const references = ['昨日高点', '昨收', '昨日低点', '昨日高点', '昨收']
    const focus = '留意高点附近的承接'
    const firstReason = '先看实际开盘，再对照昨日高点'
    const check = async (day, open) => {
      await button(open ? reveal : observe).waitFor()
      const text = await page.locator('body').innerText()
      assert.ok(!text.includes(tape.name) && !text.includes(tape.symbol) && !text.includes(tape.theme))
      assert.doesNotMatch(text, /20\d\d[-/]\d\d[-/]\d\d/)
      assert.equal(await page.locator('.chart-card>.plot .candle').count(), 60 + day)
      assert.equal(await page.locator('.date-line, [data-trade], .forecast-panel').count(), 0)
      assert.equal(await page.getByLabel('预期开盘涨跌幅').count(), 0)
      assert.equal(await button('买入').count(), open ? 0 : 1)
      assert.equal(await page.getByLabel('止损幅度').count(), 0)
      assert.equal(await page.locator('.opening-context').count(), open ? 1 : 0)
      assert.equal(await page.locator('.chart-card .feedback-open-mark').count(), open ? 1 : 0)
      const { training } = await state()
      assert.equal(training.id, tape.id)
      assert.equal(training.walk?.decisions.length ?? 0, day)
      assert.equal(!!training.walk?.observing, open)
      assert.equal(training.walk?.locked, undefined)
      assert.equal(training.walk?.expected, undefined)
      if (open) {
        assert.equal(await button(observe).count(), 0)
        assert.equal(await button('观望').count(), 0)
        const gap = signed(bars[day][1], tape.bars[59 + day][4])
        assert.ok((await page.locator('.opening-panel .feedback-gap').innerText()).includes(gap))
        const context = await page.locator('.opening-context').innerText()
        for (const label of ['上证', '深成', '竞价量']) assert.ok(context.includes(label))
        assert.doesNotMatch(await page.locator('.opening-panel').innerText(), /未模拟成交|持仓浮动|模拟盈亏|预期开盘|止损幅度/)
      } else {
        assert.equal(await page.locator('.opening-panel').count(), 0)
        assert.equal(await note.inputValue(), '')
        assert.equal(await button('参与').count(), 0)
        assert.ok(await button(observe).isEnabled())
        assert.ok(await page.locator('.walk-submit .primary').isDisabled())
        if (day) {
          const last = await page.locator('.feedback-last').innerText()
          assert.ok(last.includes(choices[day - 1]))
          assert.ok(last.includes(signed(bars[day - 1][4], bars[day - 1][1])))
        }
      }
    }
    const chart = () => page.locator('.chart-card .quote-strip,.chart-card .sub-legend,.chart-card .market-strip').allTextContents()
    await check(0, false)
    await click('10 日')
    await page.reload()
    await check(0, false)
    assert.equal((await state()).training.walk.total, 10)
    await click('5 日')
    await click('买入')
    assert.equal(await button(observe).count(), 0)
    await click('取消选择')
    await note.fill(focus)
    await layout('plan')
    const before = await chart()
    await click(observe)
    await check(0, true)
    assert.ok((await page.locator('.feedback-prior').innerText()).includes(focus))
    assert.deepEqual(await chart(), before)
    assert.ok(await button(reveal).isDisabled())
    assert.ok((await state()).revealed.includes(tape.id))
    await click(references[0])
    assert.ok(await button(reveal).isDisabled())
    await click(choices[0])
    await reason.fill(firstReason)
    await click('换一题')
    await click('取消')
    await check(0, true)
    await click('方向预测')
    await page.getByLabel('判断理由').fill('独立的预测草稿')
    await click('审美训练')
    assert.equal(await page.locator('.opening-panel').count(), 0)
    await click('逐日推演')
    await page.reload()
    await check(0, true)
    assert.equal(await reason.inputValue(), firstReason)
    const draft = (await state()).training.walk
    assert.equal(draft.choice, 'join')
    assert.equal(draft.reference, 'high')
    assert.equal(draft.note, focus)
    assert.equal(await button(choices[0]).getAttribute('aria-pressed'), 'true')
    assert.equal(await button(references[0]).getAttribute('aria-pressed'), 'true')
    assert.ok((await state()).revealed.includes(tape.id))
    await click('放大图表')
    await page.keyboard.press('ArrowRight')
    assert.equal(await page.locator('dialog .candle').count(), 60)
    assert.equal(await page.locator('dialog .quote-strip').getAttribute('data-session'), '59')
    await click('关闭')
    await layout('open')
    await click(reveal)
    await check(1, false)
    const first = (await state()).training.walk.decisions[0]
    assert.deepEqual(first.feedback, { choice: 'join', reference: 'high', reason: firstReason })
    assert.equal(first.note, focus)
    assert.equal(first.forecast, undefined)
    await page.reload()
    await check(1, false)
    await click('切换深色')
    await layout('feedback')
    await click('切换浅色')
    for (let i = 1; i < 5; i++) {
      await check(i, false)
      const prior = await chart()
      await click(observe)
      await check(i, true)
      assert.deepEqual(await chart(), prior)
      assert.ok(await button(reveal).isDisabled())
      assert.equal(await reason.inputValue(), '')
      await click(references[i])
      await click(choices[i])
      await click(reveal)
    }
    await see('5 日推演复盘')
    await see(tape.name)
    const journal = page.locator('.walk-result .walk-journal li')
    assert.equal(await journal.count(), 5)
    const firstDay = await journal.first().innerText()
    assert.ok(firstDay.includes(focus) && firstDay.includes(firstReason))
    assert.equal(await page.locator('[data-trade]').count(), 0)
    assert.doesNotMatch(await page.locator('main').innerText(), /平均绝对偏差|模拟盈亏|预期开盘/)
    const saved = await state()
    assert.equal(saved.walks.length, 1)
    const decisions = saved.walks[0].decisions
    assert.deepEqual(decisions.map(d => d.feedback.choice), ['join', 'wait', 'pass', 'join', 'pass'])
    assert.deepEqual(decisions.map(d => d.feedback.reference), ['high', 'close', 'low', 'high', 'close'])
    assert.ok(decisions.every(d => !d.forecast && !d.size && d.action === 'watch'))
    await layout('result')
    // An earlier forecast for this same tape must not take the new exercise's first-attempt slot.
    await page.evaluate(() => {
      const p = JSON.parse(localStorage.getItem('blind-tape.v1'))
      const current = p.walks[0]
      p.walks.push({
        ...current, id: crypto.randomUUID(), created: current.created - 1000,
        decisions: current.decisions.map(() => ({
          action: 'watch', note: '', forecast: { expected: 0, response: 'wait', reason: '旧版预案' },
        })),
      })
      localStorage.setItem('blind-tape.v1', JSON.stringify(p))
    })
    await page.reload()
    await see('5 日推演复盘')
    await click('训练记录')
    const search = page.getByLabel('搜索推演记录')
    const records = page.locator('.walk-history .record-info')
    await search.waitFor()
    assert.equal(await records.count(), 2)
    assert.equal(await records.filter({ hasText: '旧版记录' }).count(), 1)
    await search.fill(firstReason)
    assert.equal(await page.locator('.walk-history .record').count(), 1)
    await search.fill('')
    const historyFilter = page.locator('.walk-history .filters')
    for (const filter of ['开盘观察', '收藏', '全部']) {
      await historyFilter.getByRole('button', { name: filter, exact: true }).click()
      assert.equal(await records.count(), filter === '收藏' ? 0 : filter === '全部' ? 2 : 1)
    }
    await search.fill(firstReason)
    await records.click()
    await see('5 日推演复盘')
    await click('成长分析')
    await see('开盘选择与收盘走势')
    const breakdown = page.locator('.opening-breakdown tbody tr')
    assert.equal(await breakdown.count(), 3)
    for (const [i, label] of ['参与', '等待', '放弃'].entries()) {
      const row = breakdown.nth(i)
      assert.equal(await row.locator('th').innerText(), label)
      const moves = bars.flatMap((bar, j) => choices[j] === label ? [Math.sign(bar[4] - bar[1])] : [])
      assert.deepEqual((await row.locator('td').allTextContents()).map(v => parseInt(v, 10)),
        [moves.length, ...[1, 0, -1].map(sign => moves.filter(m => m === sign).length)])
    }
    const entries = page.locator('.feedback-entry')
    const orders = page.locator('.walk-entry')
    await see('逐日选择回看')
    assert.equal(await entries.count(), 5)
    assert.equal(await orders.count(), 0)
    await click('全部推演')
    assert.equal(await entries.count(), 5)
    assert.equal(await orders.count(), 0)
    await see('计入 1 轮推演')
    await click('只看首答')
    assert.equal(await entries.count(), 5)
    await page.getByLabel('筛选开盘选择').selectOption('等待')
    assert.equal(await entries.count(), 1)
    assert.ok((await entries.innerText()).includes('等待'))
    await layout('growth')
    await entries.click()
    await see('5 日推演复盘')
    await click('重新推演')
    await check(0, false)
    await click('训练记录')
    await search.fill('旧版预案')
    await records.filter({ hasText: '旧版记录' }).click()
    await see('平均绝对偏差')
    await click('重新推演')
    await check(0, false)
    const retained = (await state()).walks
    assert.equal(retained.length, 2)
    assert.equal(retained[1].decisions[0].forecast.reason, '旧版预案')
    // The previous product locked an order before showing the opening print.
    // Resume at that print without submitting the old order or guessing a price again.
    await page.evaluate(() => {
      const p = JSON.parse(localStorage.getItem('blind-tape.v1'))
      p.prefs.practice = 'expect'
      p.training.walk = {
        total: 5, decisions: [], note: '保留旧草稿的依据', stop: '', take: '',
        action: 'buy', expected: '1',
        locked: { order: { action: 'buy', note: '保留旧草稿的依据' }, expected: 1 },
      }
      localStorage.setItem('blind-tape.v1', JSON.stringify(p))
    })
    await page.reload()
    await check(0, true)
    assert.equal((await state()).prefs.practice, 'walk')
    assert.equal((await state()).training.walk.note, '保留旧草稿的依据')
    assert.ok(await button(reveal).isDisabled())
    await click('参与')
    await click(reveal)
    await check(1, false)
    await chooseOrder('买入')
    await page.locator('[data-trade=buy][data-day="2"]').waitFor()
    await click(observe)
    assert.equal(await button('主动卖出').count(), 0)
    await click('放弃')
    await page.reload()
    await button(reveal).waitFor()
    assert.equal(await button('放弃').getAttribute('aria-pressed'), 'true')
    await click(reveal)
    await button('持有').waitFor()
    assert.equal(await page.locator('[data-trade]').count(), 1)
    await chooseOrder('主动卖出')
    await page.locator('[data-trade=sell][data-day="4"]').waitFor()
    await chooseOrder('观望')
    await see('5 日推演复盘')
    assert.equal(await journal.count(), 5)
    assert.ok((await journal.nth(2).innerText()).includes('放弃'))
    const mixed = (await state()).walks[0].decisions
    assert.deepEqual(mixed.map(d => d.action), ['watch', 'buy', 'hold', 'sell', 'watch'])
    assert.deepEqual(mixed.map(d => d.feedback?.choice), ['join', undefined, 'pass', undefined, undefined])
    assert.ok(mixed.every(d => !d.forecast))
    await click('成长分析')
    await click('全部推演')
    assert.equal(await entries.count(), 7)
    assert.equal(await orders.count(), 2)
    await click('只看首答')
    assert.equal(await entries.count(), 5)
    assert.equal(await orders.count(), 0)
    await click('盘感训练')
    await click('方向预测')
    assert.equal(await page.getByLabel('判断理由').inputValue(), '独立的预测草稿')
    assert.deepEqual(issues, [])
    console.log('PASS integrated opening observations, mixed orders, legacy drafts, blind reveal, growth and narrow screens')
  } finally {
    await page.close()
  }
}
