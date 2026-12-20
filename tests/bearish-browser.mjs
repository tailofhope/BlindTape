import { strict as assert } from 'node:assert'

export async function testBearish(browser, url, bank) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  const issues = []
  page.setDefaultTimeout(4500)
  page.on('pageerror', e => issues.push(e.message))
  await page.route(/^https?:/, route => {
    issues.push('Unexpected external request')
    return route.abort()
  })
  await page.addInitScript(() => { Math.random = () => 0 })
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('blind-tape.v1')))
  const button = name => page.getByRole('button', { name, exact: true })
  const candles = page.locator('.chart-card>.plot .candle')
  const plan = page.locator('.day-plan')
  const result = page.locator('.walk-result')
  try {
    await page.goto(url)
    const rounds = [[5, 0], [1, 0], [10, 0], [5, 1]]
    for (const [i, [total, from]] of rounds.entries()) {
      if (i) await button('下一题').click()
      await button(total + ' 日').click()
      if (total === 1) await page.reload()
      assert.equal(await button(total + ' 日').getAttribute('aria-pressed'), 'true')
      const { training, revealed } = await state()
      const tape = bank.find(t => t.id === training.id)
      assert.ok(!revealed?.includes(tape.id))
      assert.equal(await candles.count(), 60)
      assert.ok(!(await page.locator('body').innerText()).includes(tape.name))
      if (from) {
        await plan.getByLabel('决策依据').fill('先等一天')
        await button('观望一天').click()
        assert.equal(await candles.count(), 61)
      }
      const note = i ? '反弹缩量' : ''
      if (note) await plan.getByLabel('决策依据').fill(note)
      await plan.getByRole('button', { name: /^看空/ }).click()
      await result.waitFor()
      assert.equal(await candles.count(), 60 + total)
      // Compare the two closes, even if the next opening gap reverses the verdict.
      const start = tape.bars[59 + from][4], end = tape.bars[59 + total][4]
      const verdict = end < start ? '看空命中' : end > start ? '看空未命中' : '平盘'
      const change = (end > start ? '+' : '') + ((end / start - 1) * 100).toFixed(2) + '%'
      const text = await result.locator('.bearish-result').innerText()
      assert.ok(text.includes(verdict) && text.includes(change) && text.includes(note))
      assert.equal(await result.locator('.walk-journal .skipped').count(), total - from)
      const { entries, walks, revealed: exposed } = await state()
      assert.ok(exposed.includes(tape.id))
      assert.equal(entries.length, 0)
      assert.equal(walks.length, i + 1)
      const round = walks[0]
      assert.equal(round.bearishFrom, from)
      assert.equal(round.total, total)
      assert.equal(round.decisions.length, total)
      assert.ok(round.decisions.every(d => d.action === 'watch' && d.fills.length === 0 && d.interval === 1))
      if (from) assert.equal(round.decisions[0].note, '先等一天')
      assert.equal(round.decisions[from].note, note)
      assert.ok(round.decisions.slice(from + 1).every(d => !d.note))
    }
    await page.reload()
    await result.waitFor()
    assert.equal((await state()).walks.length, rounds.length)
    for (const day of [1, 5]) {
      await button('T+' + day + ' 收盘').click()
      assert.equal(await page.locator('.quote-strip').getAttribute('data-session'), String(59 + day))
    }
    await result.locator('.skipped summary').first().click()
    await result.locator('.skipped .live-chart').waitFor()
    assert.equal(await result.locator('.live-volume-bar').count(), 240)
    await button('训练记录').click()
    await page.getByLabel('搜索推演记录').fill('看空')
    const record = page.locator('.record-info')
    assert.equal(await record.count(), rounds.length)
    await page.getByLabel('推演天数').selectOption('1')
    assert.equal(await record.count(), 1)
    await record.click()
    assert.match(await result.innerText(), /看空/)
    await button('重新推演').click()
    assert.equal(await button('1 日').getAttribute('aria-pressed'), 'true')
    assert.equal(await candles.count(), 60)
    await button('观望一天').click()
    await result.waitFor()
    assert.equal(await result.locator('.bearish-result').count(), 0)
    assert.equal((await state()).walks[0].bearishFrom, undefined)
    assert.deepEqual(issues, [])
    console.log('PASS 1/5/10-day bearish walks, mid-round close, persistence, history and replay')
  } finally {
    await page.close()
  }
}
