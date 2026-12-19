import type { Entry, Skill } from './types'

const limit = 64 * 1024
const store = 'blind-tape.skills.v1'
export const validSkillContent = (s: string) =>
  !!s.trim() && new TextEncoder().encode(s).length <= limit && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)

export async function readSkill(file: File, existing: Skill[], entries: Entry[]): Promise<Skill> {
  if (!/\.(md|txt)$/i.test(file.name)) throw Error('请选择 SKILL.md 或其他 .md、.txt 文件。')
  if (file.size > limit) throw Error('单个 Skill 不能超过 64 KB。')
  let content: string
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  } catch {
    throw Error('读取失败，请使用 UTF-8 文本。')
  }
  if (!validSkillContent(content)) throw Error('Skill 为空或包含无效字符。')
  if (existing.some((s) => s.content.trim() === content.trim())) throw Error('这个 Skill 已经导入。')
  const text = content.trim()
  const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/)
  const title = front?.[1].match(/^name:[ \t]*([^\r\n]+)/m)?.[1].trim().replace(/^['"]|['"]$/g, '')
  const body = text.slice(front?.[0].length ?? 0)
  if (!body.trim()) throw Error('请提供包含分析方法的 Skill 正文。')
  const name = (title || body.match(/^#\s+(.+)$/m)?.[1] || file.name.replace(/\.\w+$/, '')).trim().slice(0, 48)
  // Reimporting a deleted or modified namesake must not relabel historical results.
  const taken = new Set([...existing.map((s) => s.name), ...entries.map((e) => e.prediction?.skill?.name)])
  let unique = name
  for (let i = 2; taken.has(unique); i++) unique = name + ' · v' + i
  return { id: crypto.randomUUID(), name: unique, content }
}

export function loadSkills(): { skills: Skill[]; error?: string } {
  try {
    const skills = JSON.parse(localStorage.getItem(store) ?? '[]')
    if (Array.isArray(skills) && skills.every((s) =>
      typeof s?.id === 'string' && typeof s.name === 'string' && typeof s.content === 'string'
      && validSkillContent(s.content)
    )) return { skills }
  } catch {
    // Do not overwrite unreadable data or block solo training.
  }
  return { skills: [], error: '无法读取本机 Skill 库。仍可独立训练或使用原生 AI。' }
}

export function saveSkills(skills: Skill[]) {
  try {
    localStorage.setItem(store, JSON.stringify(skills))
  } catch {
    throw Error('无法保存 Skill 库，请检查本地存储空间。')
  }
}
