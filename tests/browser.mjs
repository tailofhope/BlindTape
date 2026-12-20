import { testLive } from './live-browser.mjs'
import { testBearish } from './bearish-browser.mjs'
import { testWalk } from './walk-browser.mjs'
import { testCompare } from './compare-browser.mjs'
import { testExpectation } from './expect-browser.mjs'
import { testContext } from './context-browser.mjs'
import { testChartTools } from './chart-browser.mjs'
import { testPredictions } from './prediction-browser.mjs'
import { testRange } from './range-browser.mjs'
import { testGrowth } from './growth-browser.mjs'
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { cases: { type: 'string' } } })
const bank = JSON.parse(await readFile(values.cases ?? 'src/data/cases.json', 'utf8'))
const combined = bank.concat(JSON.parse(await readFile('src/data/replays.json', 'utf8')))
const url = pathToFileURL(resolve('dist/index.html')).href
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-background-networking'],
})
const issues = []
try {
  await testBearish(browser, url, combined)
  await testLive(browser, url, combined)
  await testCompare(browser, url)
  await testExpectation(browser, url, bank)
  await testContext(browser, url, combined)
  await testChartTools(browser, url, bank)
  await testWalk(browser, url, bank)
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 } })
  page.setDefaultTimeout(4000)
  page.on('pageerror', (e) => issues.push(e.name))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) issues.push('Unexpected external request')
  })
  await page.route(/^https?:/, (route) => route.abort())
  await page.addInitScript(() => {
    window.outbound = []
    window.fetch = async (url, opts) => {
      window.outbound.push({ url, body: JSON.parse(opts.body) })
      if (window.failNext) {
        window.failNext = false
        return new Response(null, { status: 401 })
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: '离线测试回复' } }] }))
    }
  })
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).click()
  const see = (text) => page.getByText(text, { exact: false }).first().waitFor()
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('blind-tape.v1')))
  const text = () => page.locator('body').innerText()
  const noLeak = async () => {
    const id = (await state()).training.id
    const t = bank.find((t) => t.id === id)
    const visible = await text()
    assert.ok(!visible.includes(t.name) && !visible.includes(t.symbol) && !visible.includes(t.theme))
    assert.doesNotMatch(visible, /20\d\d[-/]\d\d[-/]\d\d/)
    assert.equal(await page.locator('.date-line').count(), 0)
    assert.equal(await page.locator('.plot .candle').count(), 60)
  }
  const quote = page.locator('.quote-strip').first()
  const activeDay = async () => Number(await quote.getAttribute('data-session'))
  const studies = async () =>
    await page
      .locator('.chart-card>.plot .sub-legend')
      .evaluateAll((els) => els.map((el) => el.dataset.study))
  const all = ['VOL', 'MARKET', 'MACD', 'RSI']
  await page.goto(url)
  await click('方向预测')
  await see('匿名行情')
  await noLeak()
  await see('最新收盘')
  assert.deepEqual(await studies(), all)
  assert.equal(await activeDay(), 59)
  const opening = await quote.innerText()
  const initialQuotes = await page.locator('.sub-legend').allTextContents()
  const t = bank[0]
  const expectedPrice = (i) => ((t.bars[i][4] * 100) / t.bars[0][4]).toFixed(2)
  assert.ok(opening.includes(expectedPrice(59)) && opening.includes('量比') && opening.includes('成交量'))
  assert.ok(
    opening.includes(((t.bars[59][5] * 5) / t.bars.slice(54, 59).reduce((v, r) => v + r[5], 0)).toFixed(2)),
  )
  // A version-1 profile with a half-written draft must open on the original tape.
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('blind-tape.v1'))
    delete p.prefs.studies
    p.prefs.study = 'VOL'
    p.training.draft.note = '旧版草稿'
    localStorage.setItem('blind-tape.v1', JSON.stringify(p))
  })
  await page.reload()
  await see('最新收盘')
  assert.deepEqual(await studies(), all)
  assert.equal(await page.getByLabel('判断理由').inputValue(), '旧版草稿')
  await page.getByLabel('判断理由').fill('')
  const candle = (i) => page.locator('.chart-card>.plot .candle').nth(i).locator('rect')
  await candle(19).hover({ force: true })
  assert.equal(await activeDay(), 19)
  assert.ok((await quote.innerText()).includes(expectedPrice(19)))
  const moved = await page.locator('.sub-legend').allTextContents()
  assert.ok(moved.every((value, i) => value !== initialQuotes[i]))
  await btn('看涨').hover()
  assert.equal(await activeDay(), 59)
  await candle(19).click({ force: true })
  await btn('看涨').hover()
  assert.equal(await activeDay(), 19)
  await page.keyboard.press('ArrowLeft')
  assert.equal(await activeDay(), 18)
  await click('后一日')
  assert.equal(await activeDay(), 19)
  await click('回到最新')
  assert.equal(await activeDay(), 59)
  await page.keyboard.press('ArrowLeft')
  assert.equal(await activeDay(), 58)
  await page.keyboard.press('Escape')
  assert.equal(await activeDay(), 59)
  console.log('PASS latest quote, linked cursor, sticky selection, arrow keys and preference migration')
  await click('提交判断')
  await see('请先选择')
  await click('看涨')
  await click('提交判断')
  await see('请选择一项')
  await click('均线趋势')
  await click('收藏本题')
  await page.getByLabel('判断理由').fill('练习记录唯一字样')
  await page.reload()
  await see('匿名行情')
  assert.equal(await page.getByLabel('判断理由').inputValue(), '练习记录唯一字样')
  await click('图表指标设置')
  await click('上证综指')
  await click('MA60')
  await click('RSI')
  await page.keyboard.press('Escape')
  assert.deepEqual(await studies(), ['VOL', 'MARKET', 'MACD'])
  assert.deepEqual((await state()).prefs.averages, [5, 10, 20])
  await see('沪市')
  await noLeak()
  await click('放大图表')
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('ArrowLeft')
  assert.equal(await page.locator('dialog .quote-strip').getAttribute('data-session'), '58')
  await click('关闭')
  assert.equal(await activeDay(), 58)
  await click('回到最新')
  await click('图表指标设置')
  await click('MACD')
  assert.deepEqual(await studies(), ['VOL', 'MARKET'])
  await click('全部显示')
  await page.keyboard.press('Escape')
  await see('RSI (14)')
  await see('MACD')
  assert.deepEqual(await studies(), all)
  await click('提交判断')
  const first = bank[0]
  await see(first.name)
  await see(first.bars[59][0])
  const actual = first.bars[64][4] - first.bars[59][4]
  assert.ok(actual < 0)
  if ([60, 62].some((i) => first.bars[i][4] > first.bars[59][4])) {
    await see('中途走高，期末收跌')
    await see('5 日预测未命中')
  } else await see('判断错误')
  assert.equal(await activeDay(), 64)
  await click('定位判断日')
  assert.equal(await activeDay(), 59)
  await click('查看第 5 日')
  assert.equal(await activeDay(), 64)
  await page.getByLabel('复盘笔记').fill('复盘记录唯一字样')
  assert.equal((await state()).entries.length, 1)
  console.log('PASS anonymous OHLC, indicator switching, draft, validation, reveal')
  await click('配置 AI 复盘')
  const dummy = 'only-for-local-mock'
  await page.getByLabel('API Key').fill(dummy)
  await click('应用设置')
  assert.equal(await page.evaluate(() => window.outbound.length), 0)
  await click('AI 深度复盘 · DeepSeek')
  await see('离线测试回复')
  await click('AI 设置')
  await click('智谱 GLM')
  assert.equal(await page.getByLabel('API Key').inputValue(), '')
  await page.getByLabel('API Key').fill(dummy)
  await click('应用设置')
  await page.evaluate(() => {
    window.failNext = true
  })
  await click('重新生成 · 智谱 GLM')
  await see('认证失败')
  await click('重新生成 · 智谱 GLM')
  await page.getByRole('alert').waitFor({ state: 'hidden' })
  const calls = await page.evaluate(() => window.outbound)
  assert.equal(calls.length, 3)
  assert.equal(calls[0].url, 'https://api.deepseek.com/chat/completions')
  assert.equal(calls[2].url, 'https://open.bigmodel.cn/api/paas/v4/chat/completions')
  for (const { body } of calls) {
    const prompt = body.messages[1].content
    for (const term of [first.name, first.symbol, first.id, first.bars[59][0], '唯一字样', dummy])
      assert.ok(!prompt.includes(term))
    assert.ok(Object.hasOwn(JSON.parse(prompt).metrics, '大盘成交额相对此前5日均值'))
  }
  assert.equal(await page.evaluate((key) => JSON.stringify(localStorage).includes(key), dummy), false)
  await page.reload()
  await see('离线测试回复')
  await see('配置 AI 复盘')
  console.log('PASS offline provider mocks, retry, anonymized request, no credential persistence')
  await click('下一题')
  await click('训练记录')
  await page.getByLabel('搜索训练记录').fill('不存在的关键词')
  await see('没有匹配的记录')
  await page.getByLabel('搜索训练记录').fill(first.name + ' 复盘记录唯一字样')
  await click('收藏')
  await page.locator('.record-info').click()
  await see('判断复盘')
  await click('重新盲测')
  await noLeak()
  await click('选择预测周期')
  await click('1 个交易日')
  await click('成长分析')
  await click('错题重练')
  await see('5 个交易日')
  await click('看跌')
  await click('支撑压力')
  await click('提交判断')
  await see('判断正确')
  await click('成长分析')
  assert.equal(await page.locator('.stat strong').nth(1).innerText(), '0%')
  await click('全部判断')
  assert.equal(await page.locator('.stat strong').nth(1).innerText(), '50%')
  assert.equal(await page.locator('.stat strong').last().innerText(), '0')
  await page.locator('.trail button').first().click()
  await see('判断复盘')
  console.log('PASS search, favorites, wrong horizon recall, growth and first-answer separation')
  await click('盘感训练')
  await click('切换练习模式')
  await page.getByText('大盘练习', { exact: false }).first().click()
  await see('指数 · 日 K')
  await noLeak()
  await click('换一题')
  await noLeak()
  await click('训练设置')
  await click('15 题')
  await click('10 日')
  await click('保存设置')
  await see('10 个交易日')
  await click('切换深色')
  await click('训练说明')
  await see(bank.length + ' 道')
  await page.keyboard.press('Escape')
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [900, 700],
    [768, 1024],
    [390, 844],
    [320, 700],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(150)
    const geometry = await page.evaluate(() => ({
      width: document.body.scrollWidth,
      heads: document.querySelectorAll('header').length,
      iconsOverlap:
        document.querySelector('.ask .menu').getBoundingClientRect().right >
        document.querySelector('.mascot').getBoundingClientRect().left,
      chart: document.querySelector('.plot').getBoundingClientRect().height,
    }))
    if (geometry.width > width)
      console.log(
        await page.evaluate(() =>
          Array.from(document.querySelectorAll('body *'))
            .filter((el) => el.getBoundingClientRect().right > innerWidth)
            .slice(0, 14)
            .map((el) => [el.tagName, el.getAttribute('class'), el.getBoundingClientRect().right]),
        ),
      )
    assert.ok(geometry.width <= width, 'horizontal overflow at ' + width)
    assert.equal(geometry.iconsOverlap, false)
    assert.equal(geometry.heads, 1)
    assert.ok(geometry.chart > 250)
  }
  await page.getByLabel('判断理由').fill('只填理由')
  await page.keyboard.press('ArrowLeft')
  assert.equal(await activeDay(), 59)
  await click('看涨')
  await click('提交判断')
  await see('第 10 日收盘')
  assert.equal((await state()).entries.length, 3)
  await page.setViewportSize({ width: 1280, height: 800 })
  for (const [title, board] of [
    ['沪深主板', 'main'],
    ['科创板', 'star'],
    ['创业板', 'chinext'],
    ['北交所', 'bse'],
  ]) {
    await click('切换练习模式')
    await page.locator('.mode-button+.pop button').filter({ hasText: title }).click()
    await noLeak()
    const id = (await state()).training.id
    assert.equal(bank.find((c) => c.id === id).board, board)
    await click('换一题')
    const next = (await state()).training.id
    assert.notEqual(id, next)
    assert.equal(bank.find((c) => c.id === next).board, board)
    assert.deepEqual(await studies(), all)
  }
  await click('看跌')
  await click('技术指标')
  await click('提交判断')
  const key = (await state()).training.id
  const bseTape = bank.find((t) => t.id === key)
  await see(bseTape.legacySymbol)
  await click('训练记录')
  await page.getByLabel('搜索训练记录').fill(bseTape.legacySymbol)
  await page.getByLabel('筛选板块').selectOption('bse')
  await click('全部')
  assert.equal(await page.locator('.record-info').count(), 1)
  await page.getByLabel('筛选板块').selectOption('main')
  await see('没有匹配的记录')
  console.log('PASS targeted practice on all boards and old BSE code lookup')
  assert.deepEqual(issues, [])
  console.log('PASS index practice, cycle, layout at six sizes, dark mode, no network')
  await testPredictions(browser, url, first)
  await testRange(browser, url, bank, !values.cases)
  await testGrowth(browser, url, bank)
} finally {
  await browser.close()
}
