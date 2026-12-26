import {randomBytes, randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {mkdir, mkdtemp, readFile, rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {isAbsolute, join} from 'node:path'
import {effortPreferences} from '../effort.mjs'
import {createCodex} from './codex.mjs'
import {createBridge} from './http.mjs'
import {BridgeError} from './protocol.mjs'
import {savePreference, workspaces} from './workspace.mjs'

function scope(session, signal, timeout) {
  return AbortSignal.any([session.controller.signal, signal, AbortSignal.timeout(timeout)].filter(Boolean))
}

async function readPreferences(file, readLegacy) {
  try {
    return effortPreferences(JSON.parse(await readFile(file,'utf8')))
  } catch (error) {
    if (error.code === 'ENOENT') return effortPreferences(await readLegacy?.())
    if (error instanceof SyntaxError) return {}
    throw Error('无法读取思考强度偏好。')
  }
}

async function close(session) {
  session.connection = undefined
  if (session.server?.listening) {
    await new Promise(resolve => {
      session.server.close(resolve)
      session.server.closeAllConnections()
    })
  }
  if (session.cwd) await rmdir(session.cwd).catch(()=>{})
}

export function createEngine({directory,signal,launch,picker,desktop,readLegacy}) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) throw Error('插件数据目录无效。')
  const preferencesFile = join(directory,'reasoning-effort.json')
  let current
  let stopping = Promise.resolve()

  function status() {
    const running = !!current?.connection && current.server.listening && !current.controller.signal.aborted
    return running ? {
      running,
      models: [...current.api.available],
      failedModels: current.server.failedModels(),
      efforts: structuredClone(current.api.efforts),
      preferences: {...current.preferences},
      workspace: current.folders.info()
    } : {running:false,models:[],efforts:{},preferences:{},workspace:{name:'',missing:false}}
  }

  function active() {
    if (!current?.connection || !current.server.listening || current.controller.signal.aborted) throw Error('请先启动 Codex 连接。')
    return current
  }

  async function boot(session, request) {
    const startup = scope(session,request,30000)
    await stopping
    startup.throwIfAborted()
    await mkdir(directory,{recursive:true,mode:0o700})
    session.preferences = await readPreferences(preferencesFile,readLegacy)
    session.cwd = await mkdtemp(join(tmpdir(),'fdunav-codex-'))
    session.folders = await workspaces(directory, session.cwd, picker)
    const api = session.api = createCodex(session.cwd, launch, session.folders.current)
    const list = await api.models(startup)
    startup.throwIfAborted()
    const instance = randomUUID()
    const apiKey = randomBytes(32).toString('hex')
    const server = session.server = createBridge({
      models: api.models, desktopBound: api.desktopBound,
      chat: (input,signal,emit) => api.chat(input,signal,emit,session.preferences)
    }, {instance,apiKey,signal:session.controller.signal,health:{session:instance,models:list,desktop}})
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    startup.throwIfAborted()
    session.connection = {baseUrl:'http://127.0.0.1:' + server.address().port + '/fdunav/' + instance + '/v1',apiKey}
  }

  async function start(request) {
    signal?.throwIfAborted()
    request?.throwIfAborted()
    if (!current) {
      current = {controller:new AbortController(),writes:Promise.resolve()}
      current.ready = boot(current,request)
    }
    const session = current
    try {
      await session.ready
    } catch (error) {
      if (current === session) await stop()
      if (error instanceof BridgeError || error?.name === 'AbortError') throw error
      if (error?.name === 'TimeoutError') throw Error('启动 Codex 超时，请核对登录状态。')
      throw Error('无法启动 Codex 连接，请检查本机权限和插件数据目录。')
    }
    session.controller.signal.throwIfAborted()
    request?.throwIfAborted()
    return status()
  }

  async function stop() {
    if (current) {
      const session = current
      current = undefined
      session.controller.abort()
      stopping = Promise.allSettled([session.ready,session.writes]).then(()=>close(session))
    }
    await stopping
    return status()
  }

  async function refresh(request) {
    const session = active()
    const signal = scope(session,request,26000)
    await session.server.requestModels(signal)
    signal.throwIfAborted()
    return status()
  }

  async function setEffort(model,level) {
    const session = active()
    const write = session.writes.then(async () => {
      const signal = session.controller.signal
      signal.throwIfAborted()
      if (typeof model !== 'string' || !session.api.available.includes(model) ||
          !session.api.efforts[model]?.supported?.includes(level)) throw Error('此模型不支持所选思考强度。')
      const next = {...session.preferences,[model]:level}
      try { await savePreference(preferencesFile,next,signal) }
      catch { throw Error('无法保存思考强度偏好。') }
      signal.throwIfAborted()
      session.preferences = next
      return status()
    })
    session.writes = write.catch(()=>{})
    return write
  }

  async function workspace(action,request) {
    const session = active()
    if (session.picking) throw Error('正在选择工作区。')
    const signal = scope(session,request,55000)
    session.picking = true
    try {
      await session.folders.select(action,signal)
      signal.throwIfAborted()
      return status()
    } catch {
      signal.throwIfAborted()
      throw Error('无法选择或保存工作区，请检查本机文件夹权限。')
    } finally {
      session.picking = false
    }
  }

  async function test(model,request) {
    const session = active()
    if (!session.api.available.includes(model)) throw Error('请先选择可用模型。')
    const signal = scope(session,request,50000)
    const {baseUrl,apiKey} = session.connection
    const started = performance.now()
    try {
      const result = await fetch(baseUrl+'/chat/completions',{
        method:'POST', redirect:'error', signal,
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+apiKey},
        body:JSON.stringify({model,messages:[{role:'user',content:'Reply with only OK.'}],stream:false})
      })
      const data = await result.json()
      if (!result.ok || !data?.choices?.[0]?.message?.content?.trim()) {
        throw new BridgeError(result.status,'Codex 测试失败，请检查登录状态、模型权限和额度。')
      }
      signal.throwIfAborted()
      return {elapsedMs:Math.round(performance.now()-started)}
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof BridgeError) throw error
      throw Error('无法测试本机 Codex 连接。')
    }
  }

  signal?.addEventListener('abort',()=>{ void stop() },{once:true})
  return {start,stop,status,refresh,test,setEffort,workspace,connection:()=>({...active().connection})}
}
