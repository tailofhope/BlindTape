import type { Entry } from './types'
export const providers = {
  deepseek: { title: 'DeepSeek', url: 'https://api.deepseek.com/chat/completions', model: 'deepseek-flash' },
  glm: {
    title: '智谱 GLM',
    url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    model: 'glm-5.3-flash',
  },
}
export type Connection = { provider: keyof typeof providers; model: string; apiKey: string }
export const instructions =
  '你是盘感训练教练。仅基于匿名指标，分“判断时的证据”“事后验证”“下次练习”三段简短复盘，解释一个反证，指出置信度是否有依据。区分当时可见和未来数据，不虚构行情，不给交易建议。只输出中文纯文本，限 300 字。'

export function makePrompt({ horizon, direction, tags, confidence }: Entry, metrics: Record<string, string>) {
  return JSON.stringify({ task: 'review', horizon, direction, tags, confidence, metrics })
}
type Bridge = {
  webkit?: {
    messageHandlers?: {
      blindAI?: {
        postMessage: (args: Connection & { prompt: string }) => Promise<string>
      }
    }
  }
}
export async function requestReview(connection: Connection, prompt: string): Promise<string> {
  const { provider, model, apiKey } = connection
  const bridge = (window as Bridge).webkit?.messageHandlers?.blindAI
  if (bridge) return await bridge.postMessage({ ...connection, prompt })
  const timer = new AbortController()
  const id = window.setTimeout(() => timer.abort(), 90000)
  try {
    const res = await fetch(providers[provider].url, {
      method: 'POST',
      signal: timer.signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: 'system', content: instructions },
          { role: 'user', content: prompt },
        ],
        ...(provider === 'deepseek' ? { thinking: { type: 'disabled' } } : {}),
      }),
    })
    if (!res.ok) {
      if ([401, 403].includes(res.status)) throw new Error('认证失败，请在 AI 设置中检查密钥和模型权限。')
      if ([429, 402].includes(res.status)) throw new Error('请求受限，请检查额度或稍后再试。')
      throw new Error('模型请求失败（' + res.status + '），请检查模型名或稍后重试。')
    }
    const body = await res.json()
    const text = body?.choices?.[0]?.message?.content
    if (typeof text !== 'string' || !text.trim()) throw new Error('模型没有返回复盘内容，请稍后再试。')
    return text.trim().slice(0, 4000)
  } catch (e) {
    if (timer.signal.aborted) throw new Error('复盘超时，请稍后重试。')
    if (e instanceof TypeError) throw new Error('网络不可用或浏览器限制跨域。可在 macOS 版重新尝试。')
    if (e instanceof SyntaxError) throw new Error('无法解析服务商的响应。')
    throw e
  } finally {
    window.clearTimeout(id)
  }
}
