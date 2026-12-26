import {isDeepStrictEqual as same} from 'node:util'

const journal = 'codex.switch.v2'
const editsKey = 'codex.prompts.v2'
const emptyUrl = 'http://127.0.0.1:0/v1'
const inactive = 'Codex（已断开）'
const emptyModel = 'codex-offline'
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/
const endpoint = /^http:\/\/127\.0\.0\.1:\d{4,5}\/fdunav\/([\da-f-]{36})\/v1$/
const changed = '模型档案已变化，请刷新后再操作。'
const noMatch = 'Codex 档案已被手动修改，未覆盖或删除。请在原版设置中核对当前档案。'

export async function read(promise) {
  const result = await promise
  if (!result?.ok) throw Error(result?.error || '无法读取宿主状态。')
  return result.data
}

function dormant(profile) {
  return profile?.name === inactive && profile.baseUrl === emptyUrl && profile.model === emptyModel && !profile.hasApiKey
}

function isTarget(record, profile) {
  return !!profile && (!record.id || record.id === profile.id) && profile.name === record.name &&
    profile.baseUrl === record.url && profile.hasApiKey && [record,record.pending].some(target =>
      target && profile.model === target.model && profile.responseLimitMiB === target.limit)
}

function valid(record) {
  const uid = endpoint.exec(record?.url)?.[1]
  return !!uid && uuid.test(uid) && record.name === 'Codex · ' + uid.slice(0,8) &&
    (record.id === null || uuid.test(record.id)) && (record.prior === null || uuid.test(record.prior)) &&
    typeof record.enabled === 'boolean' && typeof record.model === 'string' && Number.isInteger(record.limit)
}

export function mergeEdits(current, edits) {
  const next = {...current,toolDescriptions:{...current.toolDescriptions}}
  for (const [key,value] of Object.entries(edits)) {
    if (key === 'toolDescriptions') {
      for (const [name,text] of Object.entries(value)) {
        if (!Object.hasOwn(next.toolDescriptions,name) || typeof text !== 'string') throw Error('无效的工具说明。')
        next.toolDescriptions[name] = text.trim()
      }
    } else if (key === 'responseLimitMiB' && Number.isInteger(value)) {
      next.responseLimitMiB = value
    } else if (Object.hasOwn(current,key) && /(?:Prompt|Instructions)$/.test(key) && typeof value === 'string') {
      next[key] = value.trim()
    } else throw Error('不支持的模型设置。')
  }
  return next
}

function prompts(settings) {
  return Object.fromEntries(Object.entries(settings).filter(([key]) =>
    key === 'toolDescriptions' || /(?:Prompt|Instructions)$/.test(key)))
}

function changeSet(id,original,written,previous) {
  const saved = {id,original:{},written:{},previous:{}}
  for (const [key,value] of Object.entries(written)) {
    if (same(original[key],value) && (!previous || !Object.hasOwn(previous,key) || same(previous[key],value))) continue
    saved.original[key] = original[key]
    saved.written[key] = value
    if (previous && !same(previous[key],value)) saved.previous[key] = previous[key]
  }
  const json = JSON.stringify(saved)
  if (Buffer.byteLength(json) > 65536) throw Error('修改的提示词超出安全备份容量，请缩短后再保存。')
  return json
}

function undoPrompts(settings, changes) {
  const next = prompts(settings)
  const previous = changes.previous ?? {}
  for (const [key,original] of Object.entries(changes.original)) {
    if (key === 'toolDescriptions') {
      next[key] = {...next[key]}
      for (const [name,text] of Object.entries(original)) {
        if (next[key][name] === changes.written[key][name] || next[key][name] === previous[key]?.[name]) next[key][name] = text
      }
    } else if (next[key] === changes.written[key] || next[key] === previous[key]) next[key] = original
  }
  return next
}

export function createProfiles({host:{llm}, storage}) {
  let notice = ''
  const persist = value => read(storage.set(journal,value))
  const clear = () => read(storage.delete(journal))
  const load = async () => {
    const record = await read(storage.get(journal))
    if (record !== null && !valid(record)) throw Error('恢复记录异常，已停止自动切换。请核对原版设置。')
    return record
  }

  async function inspect() {
    const {profiles, activeProfileId} = await read(llm.listProfiles())
    const settings = await read(llm.get())
    const current = profiles.find(item => item.id === activeProfileId)
    if ((current && ['model','baseUrl','hasApiKey','responseLimitMiB'].some(k => current[k] !== settings[k])) ||
        (!current && (settings.baseUrl || activeProfileId))) throw Error(changed)
    return {profiles, activeProfileId, settings, current}
  }

  async function expect(previous) {
    const state = await inspect()
    if (!same(previous,state)) throw Error(changed)
    return state
  }

  async function restore({turnOff=false} = {}) {
    const record = await load()
    notice = ''
    if (!record) return
    let state = await inspect()
    const item = state.profiles.find(p => record.id ? p.id === record.id : p.name === record.name && p.baseUrl === record.url)
    const matched = isTarget(record,item)
    if (!matched && item && !dormant(item)) notice = noMatch
    const owned = () => matched && state.activeProfileId === item.id && isTarget(record,state.current)
    const prior = record.prior && state.profiles.find(p => p.id === record.prior)
    if (owned() && state.settings.enabled && (turnOff || !record.enabled || !prior)) {
      await expect(state)
      await read(llm.setEnabled(false))
      state = await inspect()
    }
    if (record.edits) {
      const raw = await read(storage.secrets.get(editsKey))
      if (!raw) notice = '没有可用的提示词备份，请在原版设置中核对提示词。'
      if (raw) {
        const changes = JSON.parse(raw)
        if (!record.id || changes.id !== record.id) throw Error('恢复记录不匹配，请先检查原版设置。')
        const restored = undoPrompts(state.settings,changes)
        if (!same(restored,prompts(state.settings))) {
          const target = matched ? state.profiles.find(p => p.id === record.id) : state.current
          if (!target || (matched && !isTarget(record,target))) throw Error(changed)
          await expect(state)
          await read(llm.save({...restored,profileId:target.id,baseUrl:target.baseUrl,model:target.model,
            responseLimitMiB:target.responseLimitMiB,apiKey:'',clearApiKey:false}))
          state = await inspect()
          if (!same(restored,prompts(state.settings))) throw Error(changed)
        }
      }
      await read(storage.secrets.delete(editsKey))
    }
    if (owned() && prior) {
      await expect(state)
      await read(llm.activateProfile(prior.id))
      state = await inspect()
    }
    if (owned()) {
      if (state.settings.enabled) throw Error(changed)
      await expect(state)
      await read(llm.save({...state.settings,profileId:item.id,profileName:inactive,baseUrl:emptyUrl,
        model:emptyModel,apiKey:'',clearApiKey:true}))
      notice = record.prior ? '原档案已被删除。已关闭 LLM 并清除临时凭据，请重新选择配置。' :
        '原先没有模型档案，已关闭 LLM 并清除临时凭据。宿主会保留一个已断开的空档案。'
    } else if (matched && isTarget(record,state.profiles.find(p=>p.id === item.id))) {
      await expect(state)
      await read(llm.removeProfile(item.id))
    }
    await clear()
  }

  async function takeover(before,connection,model,signal) {
    if (await load()) throw Error('请先恢复上一次连接。')
    const uid = endpoint.exec(connection.baseUrl)?.[1]
    if (!uid || !uuid.test(uid) || !connection.apiKey) throw Error('连接凭据无效。')
    const empty = dormant(before.current)
    const record = {
      prior:empty ? null : before.activeProfileId, enabled:before.settings.enabled,
      id:empty ? before.activeProfileId : null, name:'Codex · ' + uid.slice(0,8),
      url:connection.baseUrl, model, limit:before.settings.responseLimitMiB
    }
    await expect(before)
    await persist(record)
    try {
      await expect(before)
      signal.throwIfAborted()
      await read(llm.save({...before.settings, profileId:record.id, profileName:record.name,
        ...connection,model,clearApiKey:false}))
      let state = await inspect()
      const item = state.profiles.find(p => isTarget(record,p))
      if (!item) throw Error('未找到创建的 Codex 档案。')
      record.id = item.id
      await persist(record)
      signal.throwIfAborted()
      await expect(state)
      if (state.settings.enabled !== before.settings.enabled ||
          state.activeProfileId !== (record.prior || item.id)) throw Error(changed)
      if (record.prior) {
        if (!same(state.settings,before.settings)) throw Error(changed)
        await read(llm.activateProfile(item.id))
        state = await inspect()
      }
      signal.throwIfAborted()
      if (!isTarget(record,state.current) || state.settings.enabled !== before.settings.enabled) throw Error(changed)
      if (!state.settings.enabled) await read(llm.setEnabled(true))
      signal.throwIfAborted()
      notice = ''
    } catch (error) {
      await restore()
      throw error
    }
  }

  async function save(before, model, edits, signal) {
    signal.throwIfAborted()
    const record = await load()
    if (!record || !isTarget(record,before.current)) throw Error(changed)
    const next = mergeEdits(before.settings,edits)
    const written = prompts(next)
    const editing = !same(written,prompts(before.settings))
    const pending = {model,limit:next.responseLimitMiB}
    const staged = {...record,pending}
    let existing, confirmed, backup, sent = false
    if (editing) {
      if (record.edits) existing = await read(storage.secrets.get(editsKey))
      const prior = existing && JSON.parse(existing)
      if (prior && prior.id !== record.id) throw Error('提示词备份归属已变化，请先恢复配置。')
      const original = prior ? undoPrompts(before.settings,prior) : prompts(before.settings)
      confirmed = changeSet(record.id,original,written)
      backup = prior ? changeSet(record.id,original,written,prior.written) : confirmed
      staged.edits = true
    }
    try {
      await persist(staged)
      if (editing) await read(storage.secrets.set(editsKey,backup))
      await expect(before)
      signal.throwIfAborted()
      sent = true
      await read(llm.save({...next,model,profileId:record.id,apiKey:'',clearApiKey:false}))
    } catch (error) {
      const unchanged = !sent || await inspect().then(state=>same(before,state),()=>false)
      if (unchanged) {
        if (editing) {
          if (existing) await read(storage.secrets.set(editsKey,existing))
          else await read(storage.secrets.delete(editsKey))
        }
        await persist(record)
      }
      throw error
    }
    if (existing) await read(storage.secrets.set(editsKey,confirmed))
    await persist({...record,...pending,...(editing ? {edits:true} : {})})
  }

  async function status() {
    const state = await inspect()
    let record
    try { record = await load() }
    catch { return {...state,ownsGlobal:false,recovery:'无法核实恢复记录，请先核对原版设置。'} }
    const ownsGlobal = !!record && isTarget(record,state.current)
    return {...state,ownsGlobal,temporaryId:record?.id,priorId:record?.prior,
      needsCleanup:!!record && !ownsGlobal,recovery:notice}
  }

  return {inspect,expect,takeover,save,status,restore,dormant}
}
