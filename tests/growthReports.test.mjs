import assert from 'node:assert/strict'
import test from 'node:test'
import { requestGrowthReview } from '../src/ai.ts'
import { loadReports, saveReport } from '../src/growthReports.ts'

const report = {
  id: 'original', created: Date.now(), scope: { kind: 'last', count: 10 },
  start: '2026-01-01', end: '2026-01-01',
  summary: {
    task: 'growth', period: 'last', mode: 'predict', firstOnly: true,
    current: { 题数: 2, 答对: 1, 平盘: 1, 平均信心: 75, 高信心有效: 0, 高信心答对: 0 },
  },
  ai: { provider: 'local', model: 'demo', text: '本期表现有限，继续收集样本。' },
}

test('a damaged history item is kept on disk without breaking other reports or training', (t) => {
  const invalid = { ...report, scope: { kind: 'last', count: -1 } }
  const store = new Map()
  globalThis.localStorage = { getItem: (k) => store.get(k), setItem: (k, v) => store.set(k, v) }
  t.after(() => { delete globalThis.localStorage })
  saveReport(report)
  const [key] = store.keys()
  store.set(key, JSON.stringify([invalid, report]))
  assert.deepEqual(loadReports('predict').reports, [report])
  assert.ok(loadReports('predict').error)
  const next = { ...report, id: 'next' }
  assert.deepEqual(saveReport(next).reports, [next, report])
  assert.deepEqual(JSON.parse(store.get(key)), [next, invalid, report])
  store.set(key, '{')
  assert.throws(() => saveReport(report))
  assert.equal(store.get(key), '{')
  assert.deepEqual(loadReports('walk'), { reports: [] })
})

test('growth requests only send allowlisted aggregates to the native bridge', async (t) => {
  const postMessage = t.mock.fn(async () => '本期复盘')
  globalThis.window = { webkit: { messageHandlers: { blindAI: { postMessage } } } }
  t.after(() => { delete globalThis.window })
  const run = (patch) => requestGrowthReview(
    { provider: 'local', model: 'demo', apiKey: '' }, { ...report.summary, ...patch }, new AbortController().signal,
  )
  const bad = { ...report.summary.current, note: 'private' }
  await assert.rejects(run({ current: bad }))
  await assert.rejects(run({ previous: bad }))
  await assert.rejects(run({ period: 'private' }))
  assert.equal(await run({ date: report.start, skill: 'private' }), '本期复盘')
  assert.equal(postMessage.mock.callCount(), 1)
  assert.deepEqual(JSON.parse(postMessage.mock.calls[0].arguments[0].prompt), report.summary)
})
