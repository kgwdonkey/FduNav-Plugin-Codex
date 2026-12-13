// FduNav plugin API 1. This page uses only the llm settings service and navigation.
export const id = 'local.fdunav.codex'

export function connect(host = window) {
  return new Promise(resolve => {
    function accept(event) {
      const message = event.data
      if (host.parent === host || event.source !== host.parent || message?.type !== 'fdunav:connect' ||
          message.apiVersion !== 1 || message.pluginId !== id || message.surface !== 'plugin.connect' ||
          host.location.protocol !== 'fdunav-plugin:' || host.location.hostname !== id || !event.ports[0]) return
      host.removeEventListener('message', accept)
      const port = event.ports[0]
      let next = 0
      const pending = new Map()
      function finish(key, ok, value) {
        const task = pending.get(key)
        if (!task) return
        pending.delete(key)
        clearTimeout(task.timer)
        if (ok) task.resolve(value)
        else task.reject(new Error(typeof value === 'string' ? value : 'FduNav 服务调用失败。'))
      }
      function close() {
        for (const key of pending.keys()) finish(key, false, '连接已关闭，请重新打开插件页。')
      }
      port.onmessage = ({ data }) => {
        if (data?.type === 'result') finish(data.id, data.ok === true, data.value)
      }
      port.onmessageerror = close
      port.addEventListener('close', close)
      port.start()
      function request(method, args) {
        return new Promise((resolve, reject) => {
          const id = ++next
          const timer = setTimeout(() => finish(id, false, 'FduNav 请求超时，请重试。'), 100000)
          pending.set(id, { resolve, reject, timer })
          try { port.postMessage({ type: 'request', id, method, args }) }
          catch { finish(id, false, '无法与 FduNav 通信。') }
        })
      }
      port.postMessage({ type: 'signal', name: 'ready' })
      resolve({
        async llm(method, ...args) {
          const result = await request('call', ['llm.' + method, args])
          if (!result?.ok) throw new Error(result?.error || '无法访问 LLM 设置。')
          return result.data
        },
        navigate(route) { return request('navigate', [route]) }
      })
    }
    host.addEventListener('message', accept)
  })
}

export function localAddress(value) {
  const match = /^http:\/\/127\.0\.0\.1:(\d{4,5})\/[0-9a-f]{32}\/v1$/.exec(value)
  return !!match && +match[1] >= 1024 && +match[1] <= 65535
}

export function draft(settings, baseUrl, model) {
  if (!localAddress(baseUrl)) throw new Error('请粘贴连接程序显示的完整本机地址。')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(model)) throw new Error('请先读取并选择模型。')
  const { enabled, hasApiKey, ...prompts } = settings
  // FduNav uses clearApiKey on draft calls to prevent reuse of a saved key.
  return { ...prompts, baseUrl, model, apiKey: '', clearApiKey: true }
}

export async function apply(client, previous, baseUrl, model, confirmed) {
  const latest = await client.llm('get')
  if (!latest.enabled || latest.baseUrl !== previous.baseUrl || latest.model !== previous.model ||
      latest.hasApiKey !== previous.hasApiKey) {
    throw new Error('其他页面已更改 LLM 设置。请刷新并重新测试。')
  }
  if (latest.hasApiKey && !confirmed) throw new Error('请先确认是否清除原 API Key。')
  return client.llm('save', draft(latest, baseUrl, model))
}
