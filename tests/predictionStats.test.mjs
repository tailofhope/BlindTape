import assert from 'node:assert/strict'
import test from 'node:test'
import { score } from '../src/engine.ts'
import { predictionKey, predictionMode, predictionOutcome, predictionStats } from '../src/predictionStats.ts'

const bars = Array.from({ length: 70 }, (_, i) => {
  const c = i === 60 ? 101 : i === 62 ? 99 : 100
  return ['', c, c, c, c, 1]
})
const bank = new Map(['A', 'B'].map((id) => [id, { id, bars }]))
const native = { provider: 'deepseek', model: 'sample', direction: 'up', confidence: 75, reason: '趋势向上' }
const withSkill = { ...native, skill: { id: 'v1', name: '量价' }, direction: 'down' }
const attempt = (prediction, horizon = 1, direction = 'up', caseId = 'A') => ({
  caseId, horizon, direction, prediction,
})

test('AI grades the same horizon independently and omits old review-only entries', () => {
  const rows = score(
    [
      { ...attempt(undefined), ai: '盘后复盘' },
      attempt(withSkill),
      attempt(withSkill, 3, 'down'),
      attempt(withSkill, 5),
    ],
    bank,
  )
  assert.deepEqual(rows.map(predictionOutcome), [undefined, 'loss', 'win', 'flat'])
  const [group] = predictionStats(rows, false)
  assert.deepEqual(group.ai, { wins: 1, count: 2, rate: 50, label: '50%' })
  assert.deepEqual(group.user, { wins: 2, count: 2, rate: 100, label: '100%' })
  assert.deepEqual(rows.map((e) => e.outcome), ['win', 'win', 'win', 'flat'])
  assert.deepEqual(predictionStats([rows[0]], false), [])
  const [flat] = predictionStats(rows, false, 5)
  assert.deepEqual(flat.ai, { wins: 0, count: 0, rate: null, label: '—' })
  assert.deepEqual(flat.ai, flat.user)
  assert.deepEqual(predictionStats(rows, false, 10), [])
})

test('each provider, model and skill version has its own first attempt even when names coincide', () => {
  assert.equal(predictionMode(native), '原生 AI')
  assert.equal(predictionMode(withSkill), '完整 Skill')
  assert.equal(predictionMode({ ...withSkill, provider: 'glm' }), '完整 Skill')
  assert.equal(predictionMode({ ...withSkill, provider: 'local' }), '完整 Skill')
  const methods = [
    native,
    withSkill,
    { ...withSkill, provider: 'glm' },
    { ...withSkill, provider: 'local' },
    { ...withSkill, model: 'other' },
    { ...withSkill, skill: { id: 'v2', name: '量价' } },
  ]
  const rows = score(methods.map((p) => attempt(p)), bank)
  const groups = predictionStats(rows, true)
  assert.equal(groups.length, methods.length)
  for (const p of methods) {
    const group = groups.find((g) => g.key === predictionKey(p))
    assert.equal(group.ai.count, 1)
    assert.equal(group.ai.wins, p.skill ? 0 : 1)
    assert.equal(group.user.wins, 1)
    assert.deepEqual(group.skill, p.skill)
  }
})

test('legacy focus and full Skill scores stay separate for the same model and Skill ID', () => {
  const legacy = { ...native, skill: { ...withSkill.skill, focus: ['量价关系'] } }
  const emptyFocus = { ...legacy, skill: { ...legacy.skill, focus: [] } }
  assert.equal(predictionMode(legacy), '分析重点（旧版）')
  assert.equal(predictionMode(emptyFocus), predictionMode(legacy))
  assert.notEqual(predictionKey(legacy), predictionKey(withSkill))
  const rows = score([attempt(withSkill), attempt(emptyFocus), attempt(legacy, 1, 'down')], bank)
  const groups = predictionStats(rows, true)
  assert.equal(groups.length, 2)
  const full = groups.find((g) => g.key === predictionKey(withSkill))
  const old = groups.find((g) => g.key === predictionKey(legacy))
  assert.equal(full.ai.label, '0%')
  assert.equal(full.user.label, '100%')
  assert.equal(old.ai.label, '100%')
  assert.equal(old.user.label, '0%')
  assert.equal(predictionStats(rows, false).find((g) => g.key === old.key).ai.count, 2)
})

test('first answer uses the earliest paired entry per case in the selected period', () => {
  const rows = score(
    [
      attempt(withSkill, 3, 'up'),
      attempt({ ...withSkill, direction: 'up' }, 1, 'down'),
      attempt(withSkill, 3, 'down', 'B'),
      attempt(withSkill),
      attempt(native),
      attempt(undefined),
    ],
    bank,
  )
  const group = (first, period) => predictionStats(rows, first, period).find((g) => g.skill)
  assert.deepEqual(group(true).ai, { wins: 1, count: 2, rate: 50, label: '50%' })
  assert.equal(group(true).user.wins, 2)
  assert.equal(group(false).ai.count, 4)
  assert.equal(group(false).ai.wins, 3)
  assert.equal(group(true, 1).ai.wins, 0)
  assert.equal(group(true, 3).ai.wins, 2)
  assert.equal(group(true, 3).user.wins, 1)
})
