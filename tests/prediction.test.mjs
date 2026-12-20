import assert from 'node:assert/strict'
import test from 'node:test'
import { makePredictionPrompt, parsePrediction, requestPrediction, validModel } from '../src/ai.ts'
import market from '../src/data/market.json' with { type: 'json' }
import { readSkill } from '../src/skills.ts'

const bars = Object.keys(market).slice(0, 70).map((date, i) => {
  const close = i < 60 ? 7123.45 : 9876.54
  return [date, close, close + 1, close - 2, close, 7654321]
})
const tape = { id: 'hidden-case', symbol: 'hidden-symbol', name: 'hidden-name', theme: 'hidden-theme', bars }
const skill = { id: 'private-id', name: 'private-name', content: '先看 RSI14，再看量价、MA5 与放量。private-text' }
const answer = { direction: 'down', confidence: 68, reason: '收盘低于均线，但缩量可能减轻抛压。' }

test('predictions take only anonymous observations through T, independent of future prices and dates', () => {
  const prompt = (bars) => makePredictionPrompt({ ...tape, bars }, 10)
  const original = prompt(bars)
  const { metrics } = JSON.parse(original)
  assert.deepEqual(JSON.parse(original), { task: 'predict', horizon: 10, metrics })
  assert.ok(metrics.RSI14)
  assert.match(metrics.沪深成交额, /^\d+(?:\.\d{2})? 万?亿元$/)
  assert.match(metrics.大盘成交额相对此前5日均值, /^\d+\.\d{2} 倍$/)
  assert.doesNotMatch(original, /hidden-|\d{4}-\d{2}-\d{2}|7123|9876|7654321|验证|期末|期间|复盘重点/)
  assert.equal(prompt(bars.slice(0, 60)), original)
  assert.throws(() => prompt(bars.slice(0, 59)), RangeError)
})

test('full Skill preserves front matter, whitespace and exact rules even without built-in keywords', async () => {
  const content = '---\r\nname: 规则集\r\n---\r\n' + '  - 先验证条件 A，再排除 B。\r\n'.repeat(200) + '\n保留末尾\n'
  const file = new File([content], 'SKILL.md')
  const selected = await readSkill(file, [], [])
  const base = JSON.parse(makePredictionPrompt(tape, 3))
  assert.equal(selected.content, content)
  assert.deepEqual(JSON.parse(makePredictionPrompt(tape, 3, selected)), { ...base, skill: content })
  for (const bad of ['   ', '量'.repeat(22000)]) {
    assert.throws(() => makePredictionPrompt(tape, 3, { ...skill, content: bad }))
  }
})

test('imports reject duplicates, invalid or oversized files and separate deleted namesakes', async () => {
  const file = (body, name = 'SKILL.md') => new File([body], name)
  const original = file('\ufeff---\r\nname: "读图"\r\n---\r\n# 标题\r\n量价')
  const first = await readSkill(original, [], [])
  assert.equal(first.name, '读图')
  await assert.rejects(readSkill(original, [first], []))
  const second = await readSkill(file('# 读图\n均线', 'new.txt'), [], [{ prediction: { skill: first } }])
  assert.notEqual(second.id, first.id)
  assert.equal(second.name, '读图 · v2')
  for (const bad of [
    file('  '), file('---\nname: empty\n---'), file('NUL\0'), file(Uint8Array.of(0xff)),
    file('量'.repeat(22000)), file('量价', 'script.js'),
  ]) await assert.rejects(readSkill(bad, [], []))
})

test('prediction answers require a direction, bounded integer confidence and an independent reason', () => {
  const parse = (patch) => parsePrediction(JSON.stringify({ ...answer, ...patch }))
  assert.deepEqual(parse({}), answer)
  assert.equal(parse({ confidence: 50, reason: '未联网查询，量能低迷。' }).confidence, 50)
  assert.equal(parse({ confidence: 100 }).confidence, 100)
  for (const confidence of [49, 101, 55.5, '75', null]) assert.throws(() => parse({ confidence }))
  for (const reason of [
    undefined, '', '看跌', '看涨看涨', '量'.repeat(201),
    '已联网查询行情', '我已联网并获取未来走势', '经网络检索确认', '资料见 https://example.invalid/',
  ]) {
    assert.throws(() => parse({ reason }))
  }
  assert.throws(() => parse({ direction: 'flat' }))
  assert.throws(() => parse({ tools: [] }))
  assert.throws(() => parsePrediction('看涨'))
})

test('all providers receive the selected text only on Skill predictions and reject search traces', async (t) => {
  globalThis.window = { setTimeout, clearTimeout }
  t.after(() => { delete globalThis.window })
  const message = { content: JSON.stringify(answer) }
  let reply = { choices: [{ message }] }
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(reply))
  const run = (provider) => requestPrediction({ provider, model: 'demo', apiKey: '' }, tape, 1, skill)
  for (const provider of ['deepseek', 'glm', 'local']) {
    const result = await run(provider)
    const [url, options] = fetch.mock.calls.at(-1).arguments
    const { messages, tools } = JSON.parse(options.body)
    assert.equal(options.redirect, 'error')
    assert.equal(tools, undefined)
    assert.match(messages[0].content, /禁止联网.*调用工具/)
    assert.match(messages[0].content, /说明具体用到了哪条规则/)
    assert.equal(JSON.parse(messages[1].content).skill, skill.content)
    assert.doesNotMatch(options.body, /private-id|private-name/)
    if (provider === 'local') {
      assert.equal(new URL(url).hostname, '127.0.0.1')
      assert.ok(!('Authorization' in options.headers))
    }
    assert.equal(result.reason, answer.reason)
    assert.deepEqual(result.skill, { id: skill.id, name: skill.name })
    assert.ok(!('content' in result.skill) && !('apiKey' in result))
  }
  for (reply of [
    { choices: [{ message }], web_search: [{}] },
    { choices: [{ message, citations: [{}] }] },
    { choices: [{ message: { ...message, server_tool_calls: [{}] } }] },
    { choices: [{ message }], usage: { server_tool_use: { search: 1 } } },
    { choices: [{ message: { ...message, tool_calls: [{}] } }] },
    { choices: [{ message, finish_reason: 'length' }] },
  ]) await assert.rejects(run('glm'))
  assert.equal(validModel('glm', 'demo-search'), false)
  assert.equal(validModel('local', 'demo:cloud'), false)
})
