import { chromium } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-background-networking'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await mkdir('test-results', { recursive: true })
  page.on('pageerror', (e) => console.log(e.name, e.message.slice(0, 150)))
  await page.goto(pathToFileURL(resolve('dist/index.html')).href)
  const snap = async (name, width, height) => {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(220)
    await page.screenshot({ path: 'test-results/' + name + '.png', fullPage: true })
  }
  await snap('desk', 1440, 900)
  await page.locator('.plot .candle').nth(22).locator('rect').click({ force: true })
  await snap('pinned', 1360, 865)
  await page.keyboard.press('Escape')
  await page.getByLabel('图表指标设置').click()
  await snap('options', 1360, 865)
  await page.keyboard.press('Escape')
  await page.getByLabel('切换练习模式').click()
  await snap('modes', 1360, 865)
  await page.keyboard.press('Escape')
  await page.getByLabel('放大图表').click()
  await snap('expanded', 1360, 865)
  await page.getByLabel('关闭', { exact: true }).click()
  await snap('narrow', 320, 720)
  await snap('mid', 1280, 800)
  await snap('small', 930, 730)
  await snap('mobile', 390, 844)
  await page.getByLabel('切换深色').click({ timeout: 2000 })
  await snap('dark', 1360, 858)
  await page.getByLabel('切换浅色').click()
  await page.getByText('看涨', { exact: true }).click()
  await page.getByText('量价关系', { exact: true }).click()
  await page.getByText('提交判断', { exact: true }).click()
  await snap('result', 1360, 850)
  await page.getByText('成长分析', { exact: true }).click()
  await snap('growth', 1360, 850)
} finally {
  await browser.close()
}
