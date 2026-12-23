import { id, manifest, provider, localAddress, validModel, widgetId } from './profile.mjs'
export { id, version, bridgeKey, folderKey, initialModel, modelLabel, localAddress } from './profile.mjs'

function widgetState(state) {
  return state?.pluginId === id && state.id === widgetId &&
    typeof state.visible === 'boolean' && typeof state.locked === 'boolean'
}

const editLock = id + ':settings'
const editBusy = () => Error('另一窗口正在操作 Codex 设置，请稍后再试。')

async function sharedEdit(window,work) {
  if (!window.BroadcastChannel) return work ? work() : false
  const channel = new window.BroadcastChannel(editLock)
  let busy = false
  try {
    channel.onmessage = ({data}) => {
      if (data === 'check' && work) channel.postMessage('busy')
      if (data === 'busy') busy = true
    }
    channel.postMessage('check')
    await new Promise(resolve => setTimeout(resolve,50))
    if (!work) return busy
    if (busy) throw editBusy()
    return await work()
  } finally {
    channel.close()
  }
}

export function connect(window = globalThis.window) {
  return new Promise(resolve => {
    function accept(event) {
      const message = event.data
      const widget = message?.surface === 'widget.' + widgetId
      let state = message?.state?.widget
      if (window.parent === window || event.source !== window.parent || message?.type !== 'fdunav:connect' ||
          message.apiVersion !== manifest.apiVersion || message.pluginId !== id ||
          (widget ? !widgetState(state) : message.surface !== 'settings.llm' || state != null) ||
          window.location.protocol !== 'fdunav-plugin:' || window.location.hostname !== message.pluginId || !event.ports?.[0]) return
      window.removeEventListener('message', accept)
      const port = event.ports[0]
      let next = 0, closed = false
      let onState
      function update(value) {
        if (!widget || !widgetState(value)) return
        const changed = value.visible !== state.visible || value.locked !== state.locked
        state = value
        if (changed) onState?.(state)
      }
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
        closed = true
        for (const key of pending.keys()) finish(key, false, '连接已关闭，请重新打开 LLM 设置。')
      }
      port.onmessage = ({ data }) => {
        if (data?.type === 'result') finish(data.id, data.ok === true, data.value)
        if (data?.type === 'signal' && data.name === 'state') update(data.value?.widget)
      }
      port.onmessageerror = close
      port.addEventListener('close', close)
      port.start()
      function request(method, args, timeout = 100000) {
        if (closed) return Promise.reject(Error('连接已关闭，请重新打开 LLM 设置。'))
        if (widget && (state.locked || !state.visible) && !(method === 'widgets' && args[0] === 'getState')) {
          return Promise.reject(Error('请先显示并解锁 Codex 窗口。'))
        }
        return new Promise((resolve, reject) => {
          const id = ++next
          const timer = timeout == null ? undefined :
            setTimeout(() => finish(id, false, 'FduNav 请求超时，请重试。'), timeout)
          pending.set(id, { resolve, reject, timer })
          try { port.postMessage({ type: 'request', id, method, args }) }
          catch { finish(id, false, '无法与 FduNav 通信。') }
        })
      }
      let models = Promise.resolve()
      async function call(method, args) {
        const result = await request('call', ['llm.' + method, args])
        if (!result?.ok) throw new Error(result?.error || '无法访问 LLM 设置。')
        return result.data
      }
      const manager = window.navigator?.locks
      const available = manager?.query().then(() => manager,() => null)
      const widgetCall = (action,input) => request('widgets',[action,input],3000)
      const settings = message.capabilities?.settings === true
      const mobile = window.location.protocol === 'http:'
      const helper = !mobile && message.capabilities?.nativeHelper === true
      port.postMessage({ type: 'signal', name: 'ready' })
      resolve({
        mobile,
        helperLlm: helper && message.capabilities?.nativeHelperPackage === true && message.capabilities?.helperLlm === true ? {
          status: () => request('helperLlm',['status']),
          activate: (baseUrl,model) => request('helperLlm',['activate',{baseUrl,model}]),
          restore: () => request('helperLlm',['restore'])
        } : null,
        nativeHelper: helper ? {
          bundled: message.capabilities?.nativeHelperPackage === true,
          status: () => request('nativeHelper',['status'],3000),
          // A native confirmation can stay open until the user decides. Closing the port still cancels it.
          wake: () => request('nativeHelper',['wake'],null)
        } : null,
        widget: widget ? {
          onState(listener) {
            onState = listener
            listener(state)
            if (!state.visible) {
              const initial = state
              void widgetCall('getState',{id:widgetId}).then(value => {
                if (state === initial) update(value)
              }).catch(() => {})
            }
          },
          drag: region => widgetCall('setDragRegions',[region]),
          close: () => widgetCall('close',{id:widgetId})
        } : null,
        async exclusive(work) {
          const locks = await available
          if (!locks) return sharedEdit(window,work)
          return locks.request(editLock,{ifAvailable:true},lock => {
            if (!lock) throw editBusy()
            return work()
          })
        },
        async editing() {
          const locks = await available
          return locks ? (await locks.query()).held.some(lock => lock.name === editLock) : sharedEdit(window)
        },
        async llm(method, ...args) {
          if (method !== 'models') return call(method,args)
          const locks = await available
          const run = () => call(method,args)
          const task = models.then(() => locks ? locks.request(id + ':models',run) : run())
          models = task.catch(() => {})
          return task
        },
        read(key) { return request('storage', ['get', key]) },
        write(key, value) { return request('storage', ['set', { key, value }]) },
        navigate(route) {
          if (settings && route === 'settings.llm') return request('settings',['open',route])
          return widget ? widgetCall('navigate',{route}) : request('navigate', [route])
        },
        showOriginal: widget ? null : settings ? () => request('settings',['showOriginal']) :
          'onclose' in port ? () => { close(); port.close() } : null
      })
    }
    window.addEventListener('message', accept)
  })
}

export function draft(settings, baseUrl, model) {
  if (!localAddress(baseUrl)) throw new Error('请粘贴连接程序显示的完整本机地址。')
  if (!validModel(model)) throw new Error('请先读取并选择模型。')
  const { enabled, hasApiKey, ...prompts } = settings
  // FduNav uses clearApiKey on draft calls to prevent reuse of a saved key.
  return { ...prompts, baseUrl, model, apiKey: '', clearApiKey: true }
}

// Change only fields actually edited. A concurrent edit of the same field requires a reload.
export function mergeEdits(latest, previous, edits = {}) {
  const merged = { ...latest }
  for (const [key, next] of Object.entries(edits)) {
    if (key === 'toolDescriptions') {
      const tools = { ...latest.toolDescriptions }
      for (const [tool, text] of Object.entries(next)) {
        if (!Object.hasOwn(tools,tool) || typeof text !== 'string' || tools[tool] !== previous.toolDescriptions?.[tool]) {
          throw Error('工具说明已变化，请刷新后重试。')
        }
        tools[tool] = text
      }
      merged.toolDescriptions = tools
    } else {
      const supported = key === 'responseLimitMiB' ? Number.isInteger(next) :
        /(?:Prompt|Instructions)$/.test(key) && typeof next === 'string'
      if (!supported || !Object.hasOwn(previous,key) || latest[key] !== previous[key]) {
        throw Error('设置已变化，请刷新后重试。')
      }
      merged[key] = next
    }
  }
  return merged
}

export async function apply(client, previous, baseUrl, model, confirmed, edits = {}, check) {
  const latest = await client.llm('get')
  check?.()
  if (!latest.enabled || !unchanged(latest,previous)) {
    throw new Error('其他页面已更改 LLM 设置。请刷新并重新测试。')
  }
  if (latest.hasApiKey && !confirmed) throw new Error('请先确认是否清除原 API Key。')
  return client.llm('save', draft(mergeEdits(latest,previous,edits),baseUrl,model))
}

function unchanged(a, b) {
  return a.baseUrl === b.baseUrl && a.hasApiKey === b.hasApiKey && a.model === b.model
}

export function codexConfigured(settings, pair, verifiedAddress) {
  return !settings?.hasApiKey && localAddress(settings?.baseUrl) &&
    (settings.baseUrl === pair?.address || settings.baseUrl === verifiedAddress)
}

export function effectiveMode(settings, pair, verifiedAddress) {
  if (!settings?.enabled) return 'off'
  return codexConfigured(settings,pair,verifiedAddress) ? 'codex' : 'api'
}

export function canRestoreApi(settings, pair, verifiedAddress) {
  return !settings?.enabled && !!settings?.baseUrl && !!settings.model &&
    !codexConfigured(settings,pair,verifiedAddress) && (settings.hasApiKey || !localAddress(settings.baseUrl))
}

export async function changeService(client, previous, action, pair, verifiedAddress) {
  const latest = await client.llm('get')
  if (latest.enabled !== previous.enabled || !unchanged(latest,previous)) {
    throw Error('其他页面已更改 LLM 设置，请刷新后重试。')
  }
  if (action === 'restore-api') {
    if (!canRestoreApi(latest,pair,verifiedAddress)) throw Error('请在原版 LLM 设置中核对 API 配置。')
    return client.llm('setEnabled',true)
  }
  if (action === 'stop-codex' && !codexConfigured(latest,pair,verifiedAddress)) return latest
  if (action !== 'stop-codex' && action !== 'disable-llm') throw Error('未知的 LLM 操作。')
  return latest.enabled ? client.llm('setEnabled',false) : latest
}

// FduNav only permits testing enabled configurations. Undo our own toggle on failure.
export async function activate(client, previous, url, model, confirmed = false, progress = () => {}, edits = {}, profile = provider, check) {
  const latest = await client.llm('get')
  check?.()
  if (!unchanged(latest, previous) || latest.enabled !== previous.enabled) {
    throw new Error('LLM 设置已变化，请刷新后重试。')
  }
  if (latest.hasApiKey && !confirmed) throw new Error('请确认已备份原密钥。')
  const input = draft(mergeEdits(latest, previous, edits), url, model)
  let switched
  try {
    if (!latest.enabled) {
      await client.llm('setEnabled', true)
      switched = JSON.stringify({ ...latest, enabled:true })
    }
    check?.()
    progress('正在确认模型权限…')
    const models = await client.llm('models', input)
    check?.()
    if (!profile.recognize(models) || !models.includes(model)) {
      const err = new Error(profile.label(model) + ' 暂不可用，请选择其他模型。')
      err.models = models
      throw err
    }
    progress('正在测试 ' + profile.label(model) + '…')
    await client.llm('test', { ...input, connectionTestPrompt: 'Reply with only OK.' })
    check?.()
    progress('正在保存连接…')
    return await apply(client, latest, url, model, confirmed, edits, check)
  } catch (error) {
    if (switched) {
      const restore = async () => {
        const after = await client.llm('get')
        if (!after.enabled) return
        if (JSON.stringify(after) !== switched) throw Error('其他页面已更改 LLM 设置，请核对启用状态。')
        await client.llm('setEnabled', false)
      }
      try {
        await restore()
      } catch {
        const failure = new Error(error.message + ' 请在 LLM 设置中核对启用状态。')
        if (client.widget) failure.restore = restore
        throw failure
      }
    }
    throw error
  }
}
