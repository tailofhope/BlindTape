import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'

const lock = '锁定初选，看开盘'
const reveal = '锁定复选，看结果'
const signed = (v, base) => (v > base ? '+' : '') + ((v / base - 1) * 100).toFixed(2) + '%'
const groupId = ([day, , stocks]) => day + '/' + stocks.map(([symbol]) => symbol).join('-')
const capLabels = (capital, day, symbol) => {
  const cap = capital.bySymbol[symbol]
  const key = 1 + (capital.dates.indexOf(day) - cap[0]) * 2
  return [cap[key + 1], cap[key]].map((v) => (v / 100).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' 亿')
}
const gapLabel = (open, close) => {
  const magnitude = Math.abs((open / close - 1) * 100).toFixed(2)
  const label = magnitude === '0.00' ? '平开' : open > close ? '高开' : '低开'
  return '次日' + label + ' ' + magnitude + '%'
}
const strength = ([, , stocks]) => stocks.map(([, , , bars]) =>
  Number(((bars[62][3] / bars[59][3] - 1) * 100).toFixed(2)))
const percent = v => (v > 0 ? '+' : '') + v.toFixed(2) + '%'
const previousChanges = (stocks, offset) => stocks.map(([, , , bars]) =>
  '前 ' + offset + ' 日涨跌 ' + signed(bars[59 - offset][3], bars[58 - offset][3]))
const checkLabels = async (locator, expected) => {
  const compact = (s) => s.replace(/\s/g, '')
  assert.deepEqual((await locator.allInnerTexts()).map(compact), expected.map(compact))
}

async function checkLayout(page, width, height, stage) {
  await page.setViewportSize({ width, height })
  await page.mouse.move(0, 0)
  await page.evaluate(() => window.scrollTo(0, 0))
  if (stage !== 'growth') {
    await page.waitForFunction(() => {
      const charts = [...document.querySelectorAll('.compare-plot')]
      return charts.length === 3 && charts.every(chart => {
        const svg = chart.querySelector('svg')?.getBoundingClientRect()
        return svg && Math.abs(svg.width - chart.clientWidth) < 1 && Math.abs(svg.height - chart.clientHeight) < 1
      })
    })
    if (width > 720) {
      const top = await page.locator('.compare-plot').evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().top))
      assert.ok(Math.max(...top) - Math.min(...top) <= 1, 'align all charts in ' + stage + ' at ' + width)
    }
    if (stage === 'result') {
      assert.ok(await page.locator('.cmp-stock').evaluateAll(items => items.every(el => {
        const tops = [...el.querySelectorAll('.cmp-path b')].map(b => b.getBoundingClientRect().top)
        const rank = el.querySelector('.cmp-rank')?.getBoundingClientRect()
        return rank && rank.bottom <= el.querySelector('.compare-plot').getBoundingClientRect().top &&
          tops.length === 3 && Math.max(...tops) - Math.min(...tops) <= 1 && el.scrollWidth <= el.clientWidth + 1
      })), 'show rank above chart and cumulative path below at ' + width)
    }
  }
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), 'overflow ' + stage + ' at ' + width)
  if (process.env.BLINDTAPE_SNAPSHOTS) {
    await page.screenshot({ path: 'test-results/compare-' + stage + '-' + width + '.png', fullPage: stage !== 'user' || width <= 768 })
  }
}

async function offlinePage(browser, issues, height = 850) {
  const page = await browser.newPage({ viewport: { width: 1360, height }, colorScheme: 'light' })
  page.setDefaultTimeout(4500)
  page.on('pageerror', (e) => issues.push(e.message))
  await page.route(/^https?:/, (route) => {
    issues.push('Unexpected external request')
    return route.abort()
  })
  await page.addInitScript(() => { Math.random = () => 0 })
  return page
}

async function checkOpeningExample(browser, url, groups, capital, profile, issues) {
  // Identify the anonymous example from the visible close only. Never submit a second choice.
  const changes = ['+3.93%', '+3.92%', '+3.22%']
  const floats = ['362.2 亿', '691.8 亿', '4,154.2 亿']
  const gaps = ['次日低开 0.44%', '次日高开 0.55%', '次日低开 0.24%']
  const matches = groups.filter(([day, theme, stocks]) => theme === '放量突破' &&
    stocks.every(([symbol, , board, bars], i) => board === 'main' &&
      signed(bars[59][3], bars[58][3]) === changes[i] && capLabels(capital, day, symbol)[0] === floats[i]))
  assert.equal(matches.length, 1, 'the anonymous example must match exactly one trio')
  const id = groupId(matches[0])
  assert.ok(profile.compare.draft.groupId !== id, 'use a different group for the result flow')
  const stocks = matches[0][2]
  const page = await offlinePage(browser, issues, 865)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const cards = page.locator('.cmp-stock')
  const opening = cards.locator('.cmp-opening .cmp-gap')
  const today = cards.locator('.cmp-today')
  try {
    await page.addInitScript(({ profile, id }) => {
      profile.prefs.dark = false
      profile.compareActive = true
      profile.compare = { mode: '放量突破', draft: { groupId: id, reason: '' }, seen: [id] }
      localStorage.setItem('blind-tape.v1', JSON.stringify(profile))
    }, { profile, id })
    await page.goto(url)
    await button(lock).waitFor()
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
    await checkLabels(cards.locator('.cmp-cap span:first-child b'), floats)
    await checkLabels(today, changes.map(v => '判断日涨跌 ' + v))
    assert.equal(await cards.locator('.cmp-opening').count(), 0)
    await button('A').click()
    await button('量价配合').click()
    await button(lock).click()
    await button(reveal).waitFor()
    assert.ok(await button(reveal).isDisabled())
    assert.equal(await cards.first().locator('.cmp-tag').innerText(), '初选')
    assert.equal(await cards.locator('.cmp-outcome, .cmp-rank, .cmp-path, .cmp-guide').count(), 0)
    const text = await page.locator('body').innerText()
    assert.ok(!/20\d\d[-/]\d\d[-/]\d\d|次日涨跌|开盘到收盘/.test(text))
    assert.ok(stocks.every(([symbol, name]) => !text.includes(name) && !text.includes(symbol)))
    for (const [width, height] of [[1360, 865], [320, 700], [768, 1024], [1280, 720]]) {
      await checkLayout(page, width, height, 'user')
      await checkLabels(today, changes.map(v => '判断日涨跌 ' + v))
      await checkLabels(opening, gaps)
      assert.ok(await cards.evaluateAll((items) => items.every(card => {
        const gap = card.querySelector('.cmp-gap').getBoundingClientRect()
        const plot = card.querySelector('.compare-plot').getBoundingClientRect()
        const box = card.getBoundingClientRect()
        return gap.width > 0 && gap.height > 0 && gap.bottom <= plot.top + 1 &&
          gap.left >= box.left && gap.right <= box.right && card.scrollWidth <= card.clientWidth + 1
      })), 'opening gap must be visible above each chart at ' + width)
      await button('前一交易日').click()
      await checkLabels(today, previousChanges(stocks, 1))
      await checkLabels(opening, gaps)
      await button('回到判断日').click()
    }
    await cards.first().locator('.candle').nth(27).locator('rect').first().hover({ force: true })
    await checkLabels(today, previousChanges(stocks, 2))
    await checkLabels(opening, gaps)
    return id
  } finally {
    await page.close()
  }
}

export async function testCompare(browser, url) {
  const load = async (name) => JSON.parse(await readFile('src/data/' + name + '.json', 'utf8'))
  const [{ groups }, capital, amounts] = await Promise.all(['comparison', 'capital', 'marketAmount'].map(load))
  const issues = []
  const page = await offlinePage(browser, issues)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('blind-tape.v1')))
  const cards = page.locator('.cmp-stock')
  const plot = page.locator('.compare-plot')
  const reason = page.getByLabel('选择理由')
  const layout = async (stage) => {
    for (const [width, height] of [[1360, 850], [1280, 720], [768, 1024], [320, 700]]) {
      await checkLayout(page, width, height, stage)
    }
    await page.setViewportSize({ width: 1360, height: 850 })
  }
  try {
    await page.goto(url)
    await click('审美训练')
    await button(lock).waitFor()
    const profile = await state()
    const session = profile.compare
    const group = groups.find(g => groupId(g) === session.draft.groupId)
    const [day, theme, stocks] = group
    assert.equal(theme, '放量突破')
    const example = await checkOpeningExample(browser, url, groups, capital, profile, issues)
    const checkBlind = async (open) => {
      await button(open ? reveal : lock).waitFor()
      await page.locator('.compare-plot .candle').first().waitFor()
      assert.equal(await cards.count(), 3)
      assert.match(await page.locator('.cmp-goal').innerText(), /判断日收盘.*第 3 个交易日收盘.*累计涨跌幅/)
      assert.equal(await page.locator('.cmp-guide, .cmp-rank, .cmp-path, .cmp-outcome').count(), 0)
      const text = await page.locator('body').innerText()
      assert.doesNotMatch(text, /20\d\d-\d\d-\d\d|次日涨跌|开盘到收盘|观察线|守线|守住|失守/)
      const [sh, sz] = amounts[day]
      const total = sh + sz
      const amount = total >= 1e12 ? (total / 1e12).toFixed(2) + ' 万亿元' : Math.round(total / 1e8) + ' 亿元'
      assert.ok(text.includes('成交额') && text.includes(amount) && text.includes('较前 5 日均值'))
      for (const [i, [symbol, name, , bars]] of stocks.entries()) {
        assert(!text.includes(name) && !text.includes(symbol))
        assert.equal(await plot.nth(i).locator('.candle').count(), 30)
        assert.deepEqual(await cards.nth(i).locator('.cmp-cap b').allTextContents(), capLabels(capital, day, symbol))
        const opening = cards.nth(i).locator('.cmp-opening')
        assert.equal(await opening.count(), open ? 1 : 0)
        if (open) await checkLabels(opening.locator('.cmp-gap'), [gapLabel(bars[60][0], bars[59][3])])
      }
    }
    await checkBlind(false)
    await layout('initial')
    await click('前一交易日')
    await checkLabels(cards.locator('.cmp-today'), previousChanges(stocks, 1))
    await page.keyboard.press('ArrowLeft')
    await checkLabels(cards.locator('.cmp-today'), previousChanges(stocks, 2))
    await click('回到判断日')
    await click('A')
    assert.ok(await button(lock).isDisabled())
    await click('量价配合')
    await click(lock)
    await checkBlind(true)
    assert.ok(await button(reveal).isDisabled())
    await click('换一组')
    await click('取消')
    await click('全部放弃')
    await reason.fill('跳空后保留观察')
    await click('逐日推演')
    await click('审美训练')
    await page.reload()
    await checkBlind(true)
    assert.equal(await button('全部放弃').getAttribute('aria-pressed'), 'true')
    assert.equal(await reason.inputValue(), '跳空后保留观察')
    assert.equal((await state()).compare.draft.groupId, session.draft.groupId)
    await click('切换深色')
    await layout('open')
    await click('切换浅色')
    await click(reveal)
    await button('下一组').waitFor()
    await layout('result')
    const scores = strength(group)
    const best = Math.max(...scores)
    const verdicts = [best > 0 && scores[0] === best, best <= 0]
    await checkLabels(page.locator('.cmp-recap [data-hit]'), verdicts.map(v => v ? '命中' : '未命中'))
    if (best < 0) assert.match(await page.locator('.cmp-goal').innerText(), /跌幅最小.*全部放弃算命中/)
    assert.doesNotMatch(await page.locator('.compare-panel').innerText(), /观察线|守线|守住|失守/)
    const { comparisons } = await state()
    assert.equal(comparisons.length, 1)
    assert.equal(comparisons[0].line, undefined)
    assert.deepEqual(comparisons[0].first, { pick: 0, reason: '量价配合' })
    assert.deepEqual(comparisons[0].second, { pick: 3, reason: '跳空后保留观察' })
    for (const [i, [, name, , bars]] of stocks.entries()) {
      const card = cards.nth(i)
      assert.ok((await card.innerText()).includes(name))
      assert.equal(await plot.nth(i).locator('.candle').count(), 33)
      const [, , , close] = bars[59]
      const [next, , , end] = bars[60]
      const rank = scores.filter(score => score > scores[i]).length + 1
      assert.equal(await card.locator('.cmp-rank').getAttribute('data-rank'), String(rank))
      assert.equal(await card.locator('.cmp-rank').getAttribute('data-winner'), String(rank === 1 && best > 0))
      await checkLabels(card.locator('.cmp-strength b'), [percent(scores[i])])
      await checkLabels(card.locator('.cmp-path [data-day] b'), bars.slice(60, 63).map(b => signed(b[3], close)))
      await checkLabels(card.locator('.cmp-open-review b'), [signed(next, close), signed(end, next)])
    }
    await page.reload()
    await click('下一组')
    await button(lock).waitFor()
    assert.notEqual((await state()).compare.draft.groupId, session.draft.groupId)
    await click('切换练习模式')
    await page.getByRole('button', { name: /同行对照/ }).click()
    await page.locator('.cmp-topic').getByText('同行对照').waitFor()
    await click('B')
    await click('训练记录')
    await page.getByLabel('搜索审美训练记录').fill('跳空后')
    await click('复选放弃')
    await page.locator('.cmp-record').click()
    await page.locator('.cmp-recap').waitFor()
    assert.ok((await page.locator('.cmp-recap').innerText()).includes('跳空后保留观察'))
    assert.equal(await button('下一组').count(), 0)
    await page.locator('nav').getByRole('button', { name: '成长分析' }).click()
    await page.getByText('开盘改选回看').waitFor()
    assert.equal(await page.locator('.cmp-record').count(), 1)
    const expected = ['1', ...verdicts.map(hit => hit ? '100%' : '0%'), '1']
    assert.deepEqual(await page.locator('.stat strong').allTextContents(), expected)
    await layout('growth')
    await click('盘感训练')
    await page.locator('.cmp-topic').getByText('同行对照').waitFor()
    assert.equal(await button('B').getAttribute('aria-pressed'), 'true')

    // An older answer to this very group must neither replace its first modern
    // attempt nor add a data point when the user selects all attempts.
    await page.evaluate(() => {
      const p = JSON.parse(localStorage.getItem('blind-tape.v1'))
      const entry = p.comparisons[0]
      p.comparisons.push({ ...entry, id: 'previous-format', created: entry.created - 1, line: 'high',
        first: entry.second, second: { pick: 1, reason: '之前的判断' } })
      localStorage.setItem('blind-tape.v1', JSON.stringify(p))
    })
    await page.reload()
    await click('训练记录')
    await click('旧版练习')
    await page.locator('.cmp-record').click()
    await page.getByText('旧版练习回看').waitFor()
    assert.ok((await page.locator('.cmp-recap').innerText()).includes('之前的判断'))
    assert.equal(await page.locator('.cmp-rank,.cmp-recap [data-hit]').count(), 0)
    await page.locator('nav').getByRole('button', { name: '成长分析' }).click()
    await page.getByText('开盘改选回看').waitFor()
    assert.deepEqual(await page.locator('.stat strong').allTextContents(), expected)
    await click('全部对照')
    assert.deepEqual(await page.locator('.stat strong').allTextContents(), expected)
    assert.equal(await page.locator('.cmp-record').count(), 1)

    // Check a positive leader separately from the anonymous opening-only fixture.
    const positive = groups.find(g => g[0] === '2023-01-19' && g[1] === '放量突破')
    assert.notEqual(groupId(positive), example)
    const moves = strength(positive)
    const leader = moves.indexOf(Math.max(...moves))
    await page.evaluate(id => {
      const p = JSON.parse(localStorage.getItem('blind-tape.v1'))
      p.compare = { mode: '综合对照', draft: { groupId: id, reason: '' }, seen: [id] }
      localStorage.setItem('blind-tape.v1', JSON.stringify(p))
    }, groupId(positive))
    await page.reload()
    await click('ABC'[leader])
    await click('量价配合')
    await click(lock)
    await click('ABC'[leader])
    await click('维持原判')
    await click(reveal)
    await button('下一组').waitFor()
    await checkLabels(page.locator('.cmp-recap [data-hit]'), ['命中', '命中'])
    assert.equal(await cards.nth(leader).locator('.cmp-rank').getAttribute('data-winner'), 'true')
    await checkLabels(cards.locator('.cmp-strength b'), moves.map(percent))
    assert.deepEqual(moves, [-1.49, -3.28, 5.1])
    await checkLayout(page, 1360, 850, 'strength')
    assert.deepEqual(issues, [])
    console.log('PASS anonymous comparison, three-day ranking, linked charts, market amounts, history and legacy exclusion')
  } finally {
    await page.close()
  }
}
