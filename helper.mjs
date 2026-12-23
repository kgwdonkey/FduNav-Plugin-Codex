import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, unlinkSync, unwatchFile, watchFile, writeFileSync } from 'node:fs'
import { homedir, tmpdir, uptime } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createCodex } from './bridge/codex.mjs'
import { desktop, matchesPage } from './bridge/desktop.mjs'
import { installedBinary } from './bridge/download.mjs'
import { openBridge } from './bridge/launcher.mjs'
import { powershell } from './bridge/workspace.mjs'
import { bridgeKey, id, provider, version } from './profile.mjs'

const { launchRequest, launchReply } = provider.storage
const probeKey = 'launcher-probe-v1', aliveKey = 'launcher-alive-v1'
const probeTTL = 15000
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const messages = {
  codex: '请确认已安装官方 Codex CLI，能运行 codex login status，并检查网络连接。',
  login: '请运行 codex login，选择 ChatGPT 登录。',
  port: '端口已被占用。请检查是否已运行 start，或设置 FDUNAV_CODEX_PORT 后重启助手。',
  timeout: 'Codex 启动超时，请检查网络和登录状态。',
  host: '无法完成配对，请检查 FduNav 和插件状态。',
  startup: '请检查端口设置、本机配对文件和临时目录权限。'
}

function profileDir() {
  const override = process.env.FDUNAV_USER_DATA_DIR
  if (override) {
    if (!isAbsolute(override)) throw Error('请将 FDUNAV_USER_DATA_DIR 设为绝对路径。')
    return resolve(override)
  }
  const base = process.platform === 'win32' ? process.env.APPDATA :
    process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support') :
      process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  if (!base || !isAbsolute(base)) throw Error('找不到 FduNav 数据目录。')
  return join(base, 'fdunav')
}

function lockPath(file) {
  const key = createHash('sha256').update(process.platform === 'win32' ? file.toLowerCase() : file).digest('hex')
  return join(tmpdir(), 'fdunav-codex-helper-' + key + '.pid')
}

function newerProcess(pid, timestamp) {
  if (timestamp < Date.now() - uptime() * 1000 - 5000) return true
  if (process.platform !== 'win32') return false
  try {
    const script = '[Console]::Write(([DateTimeOffset](Get-Process -Id ' + pid +
      ' -ErrorAction Stop).StartTime).ToUnixTimeMilliseconds())'
    const started = execFileSync(powershell(), ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, encoding: 'utf8', timeout: 3500, stdio: ['ignore', 'pipe', 'ignore'] })
    return Number(started) > timestamp + 1000
  } catch { return false }
}

function owner(path, verify = false) {
  try {
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.size > 1024) throw Error('助手运行记录无效。')
    let data
    try { data = JSON.parse(readFileSync(path, 'utf8')) }
    catch (error) {
      if (error instanceof SyntaxError && Date.now() - stat.mtimeMs > 5000) return
      throw error
    }
    const pid = data?.pid ?? data
    if (!Number.isSafeInteger(pid) || pid <= 0) throw Error('助手运行记录无效。')
    process.kill(pid, 0)
    if (verify && newerProcess(pid, stat.mtimeMs)) return
    return data
  } catch (error) {
    if (!['ENOENT', 'ESRCH'].includes(error.code)) throw error
  }
}

async function requestStop(path) {
  const current = owner(path, true)
  if (!current) return console.log('此 FduNav 的 Codex 助手未运行。')
  if (!uuid.test(current.token)) throw Error('请在原助手窗口按 Ctrl+C 退出。')
  const marker = path + '.' + current.token + '.stop'
  try { writeFileSync(marker, '', { flag: 'wx', mode: 0o600 }) }
  catch (error) { if (error.code !== 'EEXIST') throw error }
  for (let i = 0; i < 80; i++) {
    await sleep(100)
    if (owner(path)?.token !== current.token) return console.log('Codex 助手及其连接已停止。')
  }
  throw Error('助手没有及时退出，请检查助手状态。')
}

function lock(path, stop) {
  const token = randomUUID()
  const marker = path + '.' + token + '.stop'
  const claim = () => writeFileSync(path, JSON.stringify({ pid: process.pid, token }), { flag: 'wx', mode: 0o600 })
  try {
    claim()
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    if (owner(path, true)) return
    unlinkSync(path)
    claim()
  }
  const check = setInterval(() => { if (existsSync(marker)) stop() }, 500)
  return () => {
    clearInterval(check)
    try { if (owner(path)?.token === token) unlinkSync(path) } catch {}
    try { unlinkSync(marker) } catch {}
  }
}

// The file is only a wake-up hint. The running host must independently confirm the request.
function hint(file) {
  try {
    const info = lstatSync(file)
    if (info.isFile() && info.size <= 5 * 1024 * 1024) return JSON.parse(readFileSync(file, 'utf8'))
  } catch {}
}

function valid(request, ttl, key = launchRequest) {
  const stop = key === launchRequest && request?.action === 'stop' &&
    typeof request.session === 'string' && uuid.test(request.session)
  const expected = key === probeKey ? 'ping' : 'start'
  return (request?.action === expected || stop) && typeof request.nonce === 'string' && uuid.test(request.nonce) &&
    Object.keys(request).length === (stop ? 4 : 3) && Number.isSafeInteger(request.time) &&
    request.time <= Date.now() && Date.now() - request.time < ttl
}

async function confirmed(client, request, ttl, key = launchRequest) {
  const state = await client.plugins('get')
  const plugin = state?.installed?.find(item => item.manifest?.id === id)
  if (state?.safeMode !== false || plugin?.enabled !== true ||
      !matchesPage(plugin.manifest, { allowPrevious: key === launchRequest })) return false
  const current = await client.read(key)
  return valid(current, ttl, key) && current.nonce === request.nonce && current.time === request.time &&
    current.action === request.action && current.session === request.session
}

async function existingCodex(profile, { home, cwd, workspace, signal }) {
  const api = createCodex(cwd, undefined, workspace, installedBinary(home))
  const models = await api.models(AbortSignal.any([signal, AbortSignal.timeout(25000)]))
  if (!profile.recognize(models) || !profile.choices(models).length) throw Error('没有可用模型。')
  return { api, models }
}

function failure(error) {
  if (error.code === 'EADDRINUSE' || error.code === 'EACCES' && error.syscall === 'listen') return 'port'
  if (error.name === 'TimeoutError') return 'timeout'
  if ([401, 403].includes(error.status)) return 'login'
  if ([502, 503].includes(error.status)) return 'codex'
  return 'startup'
}

async function waitForRequests(file, signal) {
  const initial = hint(file)
  const seen = new Set([initial?.[launchRequest]?.nonce, initial?.[launchReply]?.nonce, initial?.[aliveKey]?.nonce])
  let since = Date.now()
  let client, pending, active, refreshing
  let accepting = Promise.resolve(), launching = Promise.resolve()
  const warn = () => {
    if (!signal.aborted) console.error('无法连接 FduNav。请检查桌面版、插件状态和安装路径后重试。')
  }

  // A later click can be acknowledged while the model catalog is loading.
  async function serve() {
    if (!pending || signal.aborted) return
    let candidate, error
    try {
      if (active && !active.usable()) {
        active.stop()
        await active.closed
        active = null
      }
      if (active) {
        refreshing = new AbortController()
        await active.refresh(AbortSignal.any([signal, refreshing.signal]))
      } else {
        candidate = await openBridge(existingCodex, { signal, managedByHelper: true })
      }
    } catch (cause) {
      if (refreshing?.signal.aborted) {
        pending = null
        return
      }
      error = failure(cause)
    } finally {
      refreshing = null
    }
    const request = pending
    pending = null
    const nonce = request.nonce
    try {
      if (signal.aborted || !await confirmed(client, request, 52000)) return
      if (!error) {
        const bridge = active ?? candidate
        try {
          await bridge.pair(client)
          await client.write(launchReply, { nonce, status: 'ready', session: bridge.session })
          active = bridge
          console.log('连接程序已启动并配对。请回到 FduNav 的『设置 → LLM』。')
          return
        } catch { error = 'host' }
      }
      await client.write(launchReply, { nonce, status: 'error', error })
      console.error(messages[error])
    } finally {
      if (candidate && candidate !== active) {
        candidate.stop()
        await candidate.closed
      }
    }
  }

  async function stopConnection(request) {
    const { nonce, session } = request
    const bridge = active
    const reject = error => client.write(launchReply, { nonce, status: 'error', error })
    try {
      if (!bridge || session !== bridge.session || !await bridge.ownsPair(client)) return reject('unmanaged')
      if (!valid(request, 10000)) return reject('timeout')
      active = null
      bridge.stop()
      await bridge.closed
      since = Date.now()
      if (await bridge.ownsPair(client)) await client.write(bridgeKey, null)
      await client.write(launchReply, { nonce, status: 'stopped', session })
      console.log('连接程序已停止。Codex 助手继续待命。')
    } catch { if (!signal.aborted) await reject('host') }
  }

  function enqueue(request, key) {
    const probe = key === probeKey
    const ttl = probe ? probeTTL : 10000
    const fresh = () => valid(request, ttl, key) && (probe || request.time > since)
    if (!fresh() || seen.has(request.nonce)) return
    seen.add(request.nonce)
    accepting = accepting.then(async () => {
      if (signal.aborted || !fresh()) return
      // The first CLI call after login can be cold. A probe still expires after 15 s.
      const timeout = probe ? Math.min(10000, request.time + ttl - Date.now()) : 5500
      if (timeout <= 0) return
      const pinned = process.versions.electron && process.env.FDUNAV_INSTALL_DIR && client
      const target = pinned || desktop({ signal, timeout, requireRunning: true })
      if (!target) return warn()
      if (probe) {
        if (await confirmed(target, request, ttl, key)) {
          await target.write(aliveKey, { nonce: request.nonce, status: 'ready', version })
        }
        return
      }
      if (request.action === 'stop' && refreshing && active?.session === request.session) {
        if (!await confirmed(target, request, ttl)) return
        refreshing?.abort()
      }
      // Finish earlier pairing writes before accepting a stop for the live session.
      if (request.action === 'stop' && (active || !pending)) await launching
      if (!await confirmed(target, request, ttl)) return
      client = target
      if (request.action === 'stop') return stopConnection(request)
      await client.write(launchReply, { nonce: request.nonce, status: 'starting' })
      if (!valid(request, 10000)) {
        await client.write(launchReply, { nonce: request.nonce, status: 'error', error: 'timeout' })
        return
      }
      pending = request
      launching = launching.then(serve).catch(warn)
    }).catch(warn)
  }

  function changed() {
    const data = hint(file)
    enqueue(data?.[probeKey], probeKey)
    enqueue(data?.[launchRequest], launchRequest)
  }

  watchFile(file, { interval: 500 }, changed)
  changed()
  console.log('Codex 助手已待命。请在 FduNav 的「设置 → LLM」中启动连接。按 Ctrl+C 退出。')
  await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
  unwatchFile(file, changed)
  await accepting
  await launching
  await active?.closed
}

async function main() {
  if (Number(process.versions.node.split('.')[0]) < 22) throw Error('请安装 Node.js 22 或 24。')
  const file = join(profileDir(), 'plugins', 'storage', id + '.json')
  const path = lockPath(file)
  if (process.argv.includes('--stop')) return requestStop(path)
  const controller = new AbortController()
  const stop = () => controller.abort()
  const release = lock(path, stop)
  if (!release) return console.log('此 FduNav 的 Codex 助手已在运行。')
  const parent = process.ppid
  const monitor = process.versions.electron && process.env.FDUNAV_USER_DATA_DIR && parent > 1
    ? setInterval(() => {
        if (process.ppid !== parent) return stop()
        try { process.kill(parent, 0) } catch (error) {
          if (error.code === 'ESRCH') stop()
        }
      }, 2000).unref()
    : undefined
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.once(name, stop)
  if (process.argv.includes('--stop-on-eof')) process.stdin.once('end', stop).resume()
  try {
    await waitForRequests(file, controller.signal)
  } finally {
    clearInterval(monitor)
    if (process.argv.includes('--stop-on-eof')) process.stdin.pause()
    release()
  }
}

main().catch(error => {
  console.error(error.code ? '无法操作助手，请检查临时目录和本机权限。' : error.message)
  process.exitCode = 1
})
