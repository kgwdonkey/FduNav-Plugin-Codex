import { draft } from './fdunav.mjs'
import { provider, bridgeKey, localAddress, version } from './profile.mjs'

const errors = {
  codex: '找不到可用的 Codex CLI，请查看本机助手窗口。',
  login: '请用 ChatGPT 登录 Codex 后重试。',
  port: '本机端口已占用，请检查是否已运行其他连接程序。',
  timeout: '启动超时，请检查本机助手和 Codex 登录状态。',
  host: '无法与 FduNav 通信，请检查插件是否已启用。',
  startup: '启动失败，请查看本机助手窗口后重试。'
}
const delay = ms => new Promise(resolve => setTimeout(resolve,ms))
const validSession = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)

const controlKey = 'codex-control-v1'
async function fingerprint(address) {
  if (!localAddress(address)) return ''
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(address))
  return Array.from(new Uint8Array(hash),byte => byte.toString(16).padStart(2,'0')).join('')
}

export async function readControl(client, address) {
  const info = await client.read(controlKey)
  const matched = info?.identity && localAddress(address) && info.identity === await fingerprint(address)
  return {paused:info?.paused === true,verified:matched ? address : ''}
}

export async function writeControl(client, paused, address) {
  await client.write(controlKey,{paused,identity:await fingerprint(address)})
}

async function storage(task, deadline) {
  let timer
  try {
    return await Promise.race([task, new Promise((_,reject) => {
      timer = setTimeout(reject,Math.max(0,deadline - Date.now()))
    })])
  } catch {
    throw Error(errors.host)
  } finally { clearTimeout(timer) }
}

export async function probeHelper(client, valid = () => true) {
  const nonce = crypto.randomUUID(), time = Date.now(), deadline = time + 15000
  if (!valid()) return false
  await storage(client.write('launcher-probe-v1',{action:'ping',nonce,time}),deadline)
  while (valid() && Date.now() < deadline) {
    const reply = await storage(client.read('launcher-alive-v1'),deadline)
    if (reply?.nonce === nonce && reply.status === 'ready' && reply.version === version) {
      return valid() && Date.now() < deadline
    }
    await delay(400)
  }
  return false
}

const wakeErrors = {
  cancelled: '已取消唤醒助手。',
  denied: '未获得唤醒助手的授权。',
  changed: '助手文件已变化，请核对文件并重新授权。',
  busy: '助手正在处理其他操作，请稍后重试。',
  failed: 'FduNav 未能唤醒助手，请检查助手文件。',
  unsupported: '当前 FduNav 不支持唤醒助手。'
}

export async function wakeHelper(client, valid, waiting) {
  let reply
  try { reply = await client.nativeHelper.wake() }
  catch { throw Error(wakeErrors.failed) }
  if (reply?.ok !== true || !['running','started'].includes(reply.status)) {
    throw Error(Object.hasOwn(wakeErrors,reply?.code) ? wakeErrors[reply.code] : wakeErrors.failed)
  }
  waiting()
  if (!await probeHelper(client,valid)) {
    throw Error('尚未收到同版本助手的应答，请核对助手版本和状态后重试。')
  }
}

export async function launchConnector(client, helper, onStarting = () => {}) {
  const { launchRequest, launchReply } = provider.storage
  const nonce = crypto.randomUUID()
  const time = Date.now()
  let started = false
  const offline = '助手未响应。请解压插件包，双击 ' + helper + '，保持助手运行后重试。'
  let deadline = time + 10000
  await storage(client.write(launchRequest,{action:'start',nonce,time}),deadline)
  while (Date.now() < deadline) {
    const reply = await storage(client.read(launchReply),deadline)
    if (reply?.nonce === nonce) {
      if (reply.status === 'error') {
        throw Error(Object.hasOwn(errors,reply.error) ? errors[reply.error] : errors.startup)
      }
      if (reply.status === 'ready') {
        const data = await storage(client.read(bridgeKey),deadline)
        const pair = provider.parsePair(data)
        if (data?.protocol !== 1 || !pair?.models.length || !validSession(reply.session) || pair.session !== reply.session) {
          throw Error('配对信息与本次启动不一致，请重试。')
        }
        return pair
      }
      if (reply.status === 'starting' && !started) {
        started = true
        deadline = Date.now() + 60000
        onStarting()
      }
    }
    await delay(350)
  }
  throw Error(started ? errors.timeout : offline)
}

export async function stopConnector(client, pair) {
  const unmanaged = '连接程序由其他方式启动，请在对应窗口手动停止。'
  if (pair?.managedByHelper !== true || !validSession(pair.session)) throw Error(unmanaged)
  const { launchRequest, launchReply } = provider.storage
  const nonce = crypto.randomUUID(), time = Date.now(), session = pair.session
  // The helper verifies freshness within 10 s. Releasing the listener and clearing the pair can take longer.
  const deadline = time + 20000
  await storage(client.write(launchRequest,{action:'stop',nonce,time,session}),deadline)
  while (Date.now() < deadline) {
    const reply = await storage(client.read(launchReply),deadline)
    if (reply?.nonce === nonce) {
      if (reply.status === 'stopped' && reply.session === session) return true
      if (reply.status === 'error') {
        throw Error(reply.error === 'unmanaged' ? unmanaged : '助手未能停止连接，请检查助手窗口。')
      }
    }
    await delay(350)
  }
  throw Error('未收到停止确认，请检查助手窗口。')
}

export function parseHealth(ids, expectedSession) {
  if (!Array.isArray(ids) || !ids.includes('fdunav-health-v1') || ids.some(id => typeof id !== 'string')) {
    return {state:'unknown'}
  }
  function marker(prefix) {
    const matches = ids.filter(id => id.startsWith(prefix))
    return matches.length === 1 ? matches[0].slice(prefix.length) : ''
  }
  const session = marker('session-')
  if (!validSession(session) || (expectedSession && expectedSession !== session)) return {state:'mismatch'}
  const desktop = marker('desktop-')
  const cli = marker('cli-')
  if (cli === 'checking' || cli === 'unknown') {
    const state = desktop === 'offline' ? 'desktop-offline' : cli === 'checking' ? 'checking' : 'cli-unknown'
    return {state,desktop,cli,session}
  }
  if (desktop === 'offline' && cli === 'offline') return {state:'desktop-offline'}
  if (cli === 'offline') return {state:'cli-offline'}
  const raw = ids.filter(id => id.startsWith('model-')).map(id => id.slice(6))
  const models = provider.choices(raw)
  if (cli !== 'ready' || !provider.recognize(raw) || !models.length) return {state:'unknown'}
  const state = desktop === 'running' ? 'online' : desktop === 'offline' ? 'cli-only' : 'desktop-unknown'
  const failed = ids.filter(id => id.startsWith('failed-')).map(id => id.slice(7))
  return {state,session,models,failed}
}

export async function readHealth(client, settings, address, session, valid = () => true) {
  if (!settings?.enabled || !localAddress(address)) return {state:'idle'}
  const input = draft(settings,address,provider.preferredModel)
  let legacy = false, retried = false
  for (;;) {
    if (!valid()) return {state:'idle'}
    try {
      const ids = await client.llm('models',legacy ? input : { ...input,baseUrl:address + '/health' })
      if (!legacy) return parseHealth(ids,session)
      const models = provider.choices(ids)
      return provider.recognize(ids) && models.length ? {state:'legacy',models} : {state:'offline'}
    } catch (error) {
      if (error?.message === '正在获取模型，请等待完成。') {
        if (retried) return {state:'busy'}
        retried = true
        await delay(300)
      } else if (!legacy && /HTTP 404/.test(error?.message)) legacy = true
      else return {state:'offline'}
    }
  }
}
