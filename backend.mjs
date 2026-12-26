import {isDeepStrictEqual} from 'node:util'
import {randomUUID} from 'node:crypto'
import {createEngine} from './bridge/engine.mjs'
import {createProfiles,read} from './profiles.mjs'
import {provider,validModel,widgetId} from './profile.mjs'

const preference = 'codex.automatic.v2'
const lastModelKey = 'codex.last-model.v2'
const stale = '连接或模型设置已经变化，请刷新后重试。'
const flag = value => {
  if (typeof value !== 'boolean') throw Error('开关状态无效。')
  return value
}

function reason(error) {
  if (error?.name === 'TimeoutError') return '操作超时，请刷新后重试。'
  if (error?.name === 'AbortError') return '操作已取消。'
  return error instanceof Error && /[\u3400-\u9fff]/.test(error.message) ? error.message : '操作未完成，请检查 Codex 登录状态和宿主设置。'
}

export function createController(ctx, engine) {
  const profiles = createProfiles(ctx)
  const llm = ctx.host.llm
  let automatic = false, lastModel, preferenceError = ''
  let revision = randomUUID()
  let previous
  let recovery = ''
  let busy = false
  let readId = 0, lastRead = 0, writeEpoch = 0
  let closing = false
  let disposeTimer

  async function recover(options) {
    try {
      await profiles.restore(options)
      recovery = ''
    } catch (error) {
      recovery = '尚未恢复先前配置。' + reason(error)
      throw error
    }
  }

  async function initialize() {
    await recover().catch(() => {})
    try {
      const stored = await read(ctx.storage.get(lastModelKey))
      if (validModel(stored)) lastModel = stored
      automatic = await read(ctx.storage.get(preference)) === true
    } catch {
      preferenceError = '无法读取启动偏好。本次不会自动接管，请手动选择模型。'
    }
  }

  async function remember(model) {
    if (model === lastModel && !preferenceError) return
    lastModel = model
    try {
      await read(ctx.storage.set(lastModelKey,model))
      preferenceError = ''
    } catch {
      preferenceError = '模型已切换，但未能保存启动偏好。重启后请先核对模型。'
    }
  }

  function published(state) {
    const connection = engine.status()
    const {current,settings,activeProfileId,temporaryId} = state
    const ownsGlobal = state.ownsGlobal && connection.running && current?.baseUrl === engine.connection().baseUrl
    const {baseUrl,...safe} = settings
    const profilesList = state.profiles.filter(p => p.id !== temporaryId && !profiles.dormant(p))
      .map(({id,name,model,hasApiKey}) => ({id,name,model,hasApiKey}))
    const cleanup = state.needsCleanup || state.ownsGlobal && !ownsGlobal
    const warning = cleanup ? '当前配置已在其他窗口切换或修改。请先清理上次接管记录，不会切回旧配置。' : ''
    const view = {...connection,automatic,ownsGlobal,activeProfileId,profiles:profilesList,settings:safe,
      priorId:state.priorId, lastModel, preferenceError,
      preferredModel:connection.models.includes(lastModel) ? lastModel : provider.preferredModel,
      recovery:recovery || warning || state.recovery,
      recoveryAction:recovery ? 'retry' : cleanup ? 'cleanup' : 'dismiss'}
    if (!isDeepStrictEqual(previous,{view,state})) {
      revision = randomUUID()
      previous = {view,state}
    }
    return {...view,revision}
  }

  async function snapshot() {
    return published(await profiles.status())
  }

  async function perform(name, input, state, signal) {
    const {settings,profiles:list,activeProfileId,current} = state
    const before = {settings,profiles:list,activeProfileId,current}
    const model = input.model
    const owned = published(state).ownsGlobal
    if (name === 'restoreOff') {
      if (!owned) throw Error(stale)
      await profiles.expect(before)
      signal.throwIfAborted()
      await recover({turnOff:true})
      return
    }
    if (name === 'restore' || name === 'stop' || name === 'disable') {
      await recover()
      if (name !== 'restore') await engine.stop()
      if (name === 'disable') {
        closing = true
        disposeTimer = setTimeout(() => { closing = false }, 5000)
      }
      return
    }
    if (name === 'automatic') {
      const value = flag(input.enabled)
      await read(ctx.storage.set(preference,value))
      automatic = value
      return
    }
    if (name === 'models') return void await engine.refresh(signal)
    if (name === 'effort') return void await engine.setEffort(model,input.level)
    if (name === 'workspace') return void await engine.workspace(input.mode,signal)
    if (name === 'test') return await engine.test(model,signal)
    if (recovery) throw Error(recovery)
    if (name === 'start' || name === 'takeover') {
      if (state.needsCleanup || (state.ownsGlobal && !owned)) throw Error('请先清理上一次接管记录。')
      if (owned) throw Error('Codex 已接管当前配置。')
      if (name === 'start') {
        if (engine.status().running || flag(input.automatic) !== automatic) throw Error(stale)
        await engine.start(signal)
        if (!automatic) return
      }
      const {models} = engine.status()
      if (name === 'start' && lastModel && !models.includes(lastModel)) {
        throw Error('上次使用的模型当前不可用。已保留原配置，请手动选择模型后再接管。')
      }
      const chosen = (name === 'start' ? lastModel : model) ||
        (models.includes(provider.preferredModel) ? provider.preferredModel : models[0])
      if (!models.includes(chosen)) throw Error('请先选择可用的 Codex 模型。')
      await engine.test(chosen,signal)
      signal.throwIfAborted()
      try {
        await profiles.takeover(before,engine.connection(),chosen,signal)
        await remember(chosen)
      } catch (error) {
        const remaining = await profiles.status().catch(() => null)
        if (!remaining || remaining.temporaryId) recovery = '切换未完成，请重试恢复或在原版设置中核对当前档案。'
        throw error
      }
      return
    }
    if (name === 'save') {
      if (!owned || !engine.status().models.includes(model)) throw Error(stale)
      if (model !== settings.model) await engine.test(model,signal)
      signal.throwIfAborted()
      await profiles.save(before,model,input.edits ?? {},signal)
      await remember(model)
      return
    }
    if (name === 'activateProfile') {
      const target = list.find(p => p.id === input.id)
      if (!target || profiles.dormant(target) || target.id === state.temporaryId) throw Error('请选择现有的 API 配置。')
      await profiles.expect(before)
      if (owned || state.needsCleanup) throw Error('请先恢复或清理上一次接管记录。')
      signal.throwIfAborted()
      await read(llm.activateProfile(target.id))
      return
    }
    if (name === 'setEnabled') {
      if (owned || (input.enabled && (!current || profiles.dormant(current)))) throw Error('请先恢复或选择可用的 API 配置。')
      await profiles.expect(before)
      signal.throwIfAborted()
      await read(llm.setEnabled(flag(input.enabled)))
      return
    }
    throw Error('不支持的连接操作。')
  }

  async function control(name, input, request) {
    if (closing) throw Error('正在停用插件。')
    const signal = AbortSignal.any([ctx.plugin.signal,request,AbortSignal.timeout(55000)])
    signal.throwIfAborted()
    if (busy) throw Error('另一个窗口正在操作，请稍后刷新。')
    if (name === 'snapshot') {
      const id = ++readId, epoch = writeEpoch
      const state = await profiles.status()
      signal.throwIfAborted()
      if (epoch !== writeEpoch) throw Error(stale)
      // A slower settings window must not rewind the shared revision.
      if (id < lastRead) return {...previous.view,revision}
      lastRead = id
      return published(state)
    }
    ++writeEpoch
    busy = true
    try {
      const state = await profiles.status()
      if (published(state).revision !== input?.revision) throw Error(stale)
      signal.throwIfAborted()
      const extra = await perform(name,input,state,signal)
      return {...await snapshot(),...extra}
    } finally {
      busy = false
      if (!ctx.plugin.signal.aborted) void ctx.events.emit('codex.changed')
    }
  }

  return {initialize,control,dispose:async () => {
    clearTimeout(disposeTimer)
    await engine.stop()
  }}
}

export async function activate(ctx) {
  const engine = createEngine({
    directory:ctx.storage.directory,
    signal:ctx.plugin.signal,
    readLegacy:()=>read(ctx.storage.get('reasoning-effort-v1')).catch(()=>undefined)
  })
  const controller = createController(ctx,engine)
  const tickets = new Map()
  let widgetLife = new AbortController()
  const visibility = ctx.events.on('host:widgets.changed', state => {
    if (state?.pluginId !== ctx.plugin.id || state.id !== widgetId || (state.open && state.visible && !state.locked)) return
    widgetLife.abort()
    widgetLife = new AbortController()
  })
  const unsubscribe = ctx.events.on('codex.prepare', message => {
    const {ticket,widget} = message ?? {}
    const now = performance.now()
    for (const [key,permit] of tickets) if (permit.expiry < now || permit.scope?.aborted) tickets.delete(key)
    if (typeof ticket === 'string' && /^[a-f0-9-]{36}$/.test(ticket) && typeof widget === 'boolean' && tickets.size < 48) {
      tickets.set(ticket,{expiry:now+10000,scope:widget ? widgetLife.signal : null})
    }
  })
  ctx.services.expose({
    async control(ticket, name, input, {signal} = {}) {
      const permit = tickets.get(ticket)
      tickets.delete(ticket)
      if (!permit || permit.expiry < performance.now() || !signal) return {ok:false,error:'此操作只能由当前插件界面发起。'}
      try {
        if (permit.scope) {
          signal = AbortSignal.any([signal,permit.scope])
          signal.throwIfAborted()
          const widget = await read(ctx.window.widgets.getState(widgetId))
          if (!widget.open || !widget.visible || widget.locked) throw Error('组件已隐藏或锁定。')
        }
        return {ok:true,data:await controller.control(name,input,signal)}
      } catch (error) {
        return {ok:false,error:reason(error)}
      }
    }
  })
  await controller.initialize()
  return async () => {
    visibility()
    unsubscribe()
    widgetLife.abort()
    tickets.clear()
    await controller.dispose()
  }
}
