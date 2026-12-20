import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'

export async function testContext(browser, url, bank) {
  const load = async name => JSON.parse(await readFile('src/data/' + name + '.json', 'utf8'))
  const amounts = await load('marketAmount')
  const [caps, minutes, market, comparison] = await Promise.all(['capital', 'intraday', 'market', 'comparison'].map(load))
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  page.setDefaultTimeout(4500)
  const issues = []
  page.on('pageerror', e => issues.push(e.message))
  await page.route(/^https?:/, route => { issues.push('Unexpected request'); return route.abort() })
  await page.addInitScript(() => { Math.random = () => 0 })
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('blind-tape.v1')))
  const current = async () => {
    const p = await state()
    return bank.find(t => t.id === p.training.id)
  }
  const screenshot = async id => {
    if (process.env.BLINDTAPE_SNAPSHOTS) await page.screenshot({ path: 'test-results/context-' + id + '.png' })
  }
  const inspect = async (tape, i) => {
    const day = tape.bars[i][0]
    const data = caps.bySymbol[tape.symbol]
    const pos = (caps.dates.indexOf(day) - data[0]) * 2 + 1
    const cap = j => (data[pos + j] / 100).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' 亿'
    const vol = d => amounts[d][0] + amounts[d][1]
    const days = Object.keys(market).sort()
    const d = days.indexOf(day)
    const mean = days.slice(d - 5, d).reduce((a, x) => a + vol(x), 0) / 5
    assert.deepEqual(await page.locator('.chart-card .market-strip b').allTextContents(), [
      vol(day) >= 1e12 ? (vol(day) / 1e12).toFixed(2) + ' 万亿元' : (vol(day) / 1e8).toFixed(0) + ' 亿元', (vol(day) / mean).toFixed(2) + ' 倍', cap(1), cap(0),
    ])
  }
  const chooseDate = async d => {
    await click('题库时间范围')
    await page.getByLabel('起始日期').fill(d)
    await page.getByLabel('结束日期').fill(d)
    await page.getByText('可用 1 组').waitFor()
    await click('保存设置')
  }
  try {
    await page.goto(url)
    await click('切换练习模式')
    const menu = page.locator('.single-mode+.pop')
    await screenshot('modes')
    assert.equal(await menu.locator('button').filter({ hasText: '分时回放' }).count(), 0)
    assert.equal(await menu.locator('button').filter({ hasText: '随机练习' }).locator('small').innerText(), '726 题')
    await menu.locator('button').filter({ hasText: '首板次日' }).click()
    assert.equal((await state()).training.drill, 'first')
    await click('切换练习模式')
    await menu.locator('button').filter({ hasText: '竞价观察' }).click()
    const tape = await current()
    assert.equal((await state()).training.drill, 'auction')
    await inspect(tape, 59)
    await page.keyboard.press('ArrowLeft')
    await inspect(tape, 58)
    await click('回到最新')
    await click('进入次日分时')
    await page.locator('.live-panel').waitFor()
    await inspect(tape, 59)
    const [day] = tape.bars[60]
    const lots = (minutes[tape.symbol][day][2] / 100).toLocaleString('zh-CN')
    assert((await page.locator('.opening-context').innerText()).includes(lots + ' 手'))
    await click('到收盘')
    await inspect(tape, 60)
    await click('查看市场环境')
    const m = page.locator('.minute-replay')
    assert((await page.locator('.market-board').innerText()).includes('涨跌幅排第'))
    assert((await m.innerText()).includes('09:25 竞价成交 ' + lots))
    await click('再看 1 分钟')
    assert((await m.innerText()).includes('09:32'))
    await click('看全天')
    assert.match(await m.locator('h3+b').innerText(), /^15:00/)
    await screenshot('minutes')
    await click('重看')
    assert.match(await m.locator('h3+b').innerText(), /^09:31/)
    await click('关闭')
    await click('方向预测')
    await click('选择预测周期')
    await click('3 个交易日')
    const before = await current()
    await click('看涨')
    await click('量价关系')
    await click('提交判断')
    await click('练相似新题')
    const after = await current()
    assert.equal(after.theme, before.theme)
    assert.equal(after.kind, before.kind)
    assert(![before.id, tape.id].includes(after.id))
    assert.equal((await state()).training.retryPeriod, 3)
    await click('审美训练')
    const unique = comparison.groups.find(([day]) => !bank.some(t => t.bars[59][0] === day))[0]
    await chooseDate(unique)
    await page.reload()
    assert((await state()).compare.draft.groupId.startsWith(unique + '/'))
    await chooseDate('2026-11-27')
    await click('切换练习模式')
    await page.locator('.mode-button+.pop button').filter({ hasText: '分时对照' }).click()
    await click('A')
    await click('量价配合')
    await click('锁定初选，看开盘')
    const open = await state()
    assert.equal(open.compare.mode, '分时对照')
    assert(open.revealed.includes(open.compare.draft.groupId))
    assert.equal(await page.locator('.cmp-opening').filter({ hasText: '竞价量' }).count(), 3)
    assert.equal(await page.locator('.cmp-minute').count(), 0)
    await click('A')
    await click('维持原判')
    await click('锁定复选，看结果')
    assert.equal(await page.locator('.cmp-minute').count(), 3)
    await page.locator('.cmp-minute').first().click()
    await click('看全天')
    await click('第 2 日')
    assert.match(await m.locator('h3+b').innerText(), /^09:31/)
    await click('关闭')
    await click('方向预测')
    assert.equal((await current()).id, after.id)
    assert.equal((await state()).prefs.dateRange, undefined)
    assert.deepEqual(issues, [])
    console.log('PASS historical market and float, drills, auction, one-minute replay, similar cases and independent comparison dates')
  } finally {
    await page.close()
  }
}
