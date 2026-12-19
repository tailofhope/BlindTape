import { strict as assert } from 'node:assert'

export async function testGrowth(browser, url, bank) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  const issues = []
  page.setDefaultTimeout(4500)
  page.on('pageerror', (e) => issues.push(e.name))
  await page.route(/^https?:/, (route) => {
    issues.push('Unexpected external request')
    return route.abort()
  })
  await page.addInitScript(() => {
    window.calls = []
    window.fetch = async (_, opts) => {
      const body = JSON.parse(opts.body)
      window.calls.push(body)
      const label = window.reply
      if (label === '失败') return new Response(null, { status: 401 })
      // Deliver the cancelled request late, even though its signal has been aborted.
      if (label === '迟到') await new Promise((resolve) => { window.resume = resolve })
      const content = '本期表现：' + label + '样本有限。\n容易忽略的信号：反例。\n下次练习：写一条反证。'
      return Response.json({ choices: [{ message: { content } }] })
    }
  })
  const card = page.locator('.growth-review')
  const latest = card.locator('.report-body')
  const dialog = page.getByRole('dialog')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const table = (root) => root.getByRole('table', { name: '训练报表' }).innerText()
  const generate = async (text) => {
    await page.evaluate((s) => { window.reply = s }, text)
    await click('生成复盘报告')
  }
  const checkPrompt = async (mode, period, first, current, previous) => {
    const body = await page.evaluate(() => window.calls.at(-1))
    const prompt = JSON.parse(body.messages[1].content)
    assert.deepEqual(prompt, {
      task: 'growth', mode, period, firstOnly: first, current: prompt.current,
      ...(previous && { previous: prompt.previous }),
    })
    assert.equal(prompt.current.题数, current)
    assert.equal(prompt.previous?.题数, previous)
    assert.ok([...Object.values(prompt.current), ...Object.values(prompt.previous ?? {})].every(Number.isInteger))
    assert.doesNotMatch(JSON.stringify(body), /私密|growth-mock-value|\d{4}-\d{2}-\d{2}/)
    for (const t of bank.slice(0, 5)) {
      for (const term of [t.id, t.name, t.symbol]) assert.ok(!body.messages[1].content.includes(term))
    }
  }
  const history = async (count, index) => {
    await click('历史报告')
    const items = dialog.locator('.report-item')
    await items.first().waitFor()
    assert.equal(await items.count(), count)
    await items.nth(index).click()
    await dialog.locator('.report-body').waitFor()
  }
  try {
    await page.goto(url)
    await click('成长分析')
    assert.ok(await button('保存报表').isDisabled())
    // The newest prediction repeats a tape whose first answer was in the preceding week.
    await page.evaluate((ids) => {
      const profile = JSON.parse(localStorage.getItem('blind-tape.v1'))
      const row = (n, days) => {
        const d = new Date()
        d.setDate(d.getDate() - days)
        const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((v) => String(v).padStart(2, '0')).join('-')
        return { id: '私密-' + days, created: d.getTime(), day, caseId: ids[n], reflection: '私密笔记' }
      }
      profile.prefs.practice = 'predict'
      profile.entries = [0, 1, 6, 7, 8, 14].map((days, i) => ({
        ...row([0, 1, 2, 3, 0, 4][i], days), note: '私密理由', ai: '私密单题复盘',
        direction: 'up', horizon: 5, tags: ['量价关系'], confidence: 85,
      }))
      profile.walks = [{
        ...row(1, 0), total: 5, decisions: Array(5).fill({ action: 'watch', note: '私密决策' }),
      }]
      localStorage.setItem('blind-tape.v1', JSON.stringify(profile))
    }, bank.slice(0, 5).map((t) => t.id))
    await page.reload()
    await click('成长分析')
    assert.equal(await button('最近一周').getAttribute('aria-pressed'), 'true')
    await click('保存报表')
    const original = await table(latest)
    await click('连接 AI')
    await dialog.getByLabel('API Key').fill('growth-mock-value')
    await click('应用设置')
    assert.equal(await page.evaluate(() => window.calls.length), 0)
    await card.locator('[data-blind-growth]').waitFor()
    await generate('周报')
    await latest.getByText('周报样本').waitFor()
    await checkPrompt('predict', 'week', true, 2, 2)
    assert.equal(await table(latest), original)
    await click('全部判断')
    await click('最近 N 题')
    const count = card.getByLabel('复盘题数')
    assert.equal(await count.inputValue(), '20')
    for (const invalid of ['', '0', '2.5']) {
      await count.fill(invalid)
      assert.ok(await button('生成复盘报告').isDisabled() && await button('保存报表').isDisabled())
    }
    await count.fill('2')
    await generate('失败')
    await card.getByRole('alert').waitFor()
    await generate('迟到')
    await click('取消生成')
    await generate('两题')
    await latest.getByText('两题样本').waitFor()
    await checkPrompt('predict', 'last', false, 2, 2)
    await page.evaluate(() => window.resume())
    assert.equal(await page.evaluate(() => window.calls.length), 4)
    if (process.env.BLINDTAPE_SNAPSHOTS) await card.screenshot({ path: 'test-results/report-predict.png' })
    await page.setViewportSize({ width: 320, height: 720 })
    await click('切换深色')
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
    await click('逐日推演')
    assert.equal(await latest.count(), 0)
    await generate('推演')
    await latest.getByText('推演样本').waitFor()
    await checkPrompt('walk', 'week', true, 1)
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('growth-mock-value')), false)
    // A saved table must retain its original numerator and denominator across changes and reloads.
    await page.evaluate(() => {
      const p = JSON.parse(localStorage.getItem('blind-tape.v1'))
      p.entries = p.entries.slice(0, 1)
      localStorage.setItem('blind-tape.v1', JSON.stringify(p))
    })
    await page.reload()
    await click('成长分析')
    await latest.getByText('推演样本').waitFor()
    await history(1, 0)
    await dialog.getByText('推演样本').waitFor()
    await click('关闭')
    await click('方向预测')
    await latest.getByText('两题样本').waitFor()
    await history(3, 1)
    await dialog.getByText('周报样本').waitFor()
    assert.equal(await table(dialog), original)
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
    if (process.env.BLINDTAPE_SNAPSHOTS) await dialog.screenshot({ path: 'test-results/report-history.png' })
    await click('关闭')
    await history(3, 2)
    assert.equal(await table(dialog), original)
    assert.equal(await page.evaluate(() => window.calls.length), 0)
    await click('关闭')
    await click('连接 AI')
    await dialog.getByLabel('API Key').fill('growth-mock-value')
    await click('应用设置')
    await page.evaluate(() => {
      const write = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith('blind-tape.growth.')) {
          Storage.prototype.setItem = write
          throw new DOMException('Full', 'QuotaExceededError')
        }
        return write.call(this, key, value)
      }
    })
    await generate('暂存')
    await latest.getByText('暂存样本').waitFor()
    await click('重试保存')
    assert.equal(await page.evaluate(() => window.calls.length), 1)
    await history(4, 0)
    await dialog.getByText('暂存样本').waitFor()
    await click('关闭')
    // The archive remains readable even if none of its original tapes are still available.
    await page.evaluate(() => {
      const p = JSON.parse(localStorage.getItem('blind-tape.v1'))
      p.entries = []
      localStorage.setItem('blind-tape.v1', JSON.stringify(p))
    })
    await page.reload()
    await click('成长分析')
    assert.ok(await button('保存报表').isDisabled())
    await history(4, 2)
    assert.equal(await table(dialog), original)
    assert.deepEqual(issues, [])
    console.log('PASS growth reports, anonymous prompts, retry, cancellation, offline snapshots and mode history')
  } finally {
    await page.close()
  }
}
