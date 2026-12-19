import { spawn, execFile, execFileSync } from 'node:child_process'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { provider } from '../profile.mjs'
import { powershell } from './workspace.mjs'
import { BridgeError } from './protocol.mjs'

// Codex Desktop now ships as ChatGPT.exe. The CLI, tray helpers and ordinary
// ChatGPT windows must not count as an open Codex desktop.
export const codexPackage = /^[a-z]:\\(?:Program Files\\)?WindowsApps\\OpenAI\.Codex_[\d.]+_(?:x64|x86|arm64)__2p2nqsd0c76g0\\app\\(?:ChatGPT|Codex)\.exe$/i

const windowsWindow = `
$ErrorActionPreference = 'Stop'
$sessionId = [Diagnostics.Process]::GetCurrentProcess().SessionId
function Get-CodexWindow([switch]$Identity) {
  $uncertain = $false
  foreach ($name in 'ChatGPT','Codex') {
    foreach ($p in [Diagnostics.Process]::GetProcessesByName($name)) {
      try {
        if ($p.SessionId -ne $sessionId -or $p.MainWindowHandle -eq 0) { continue }
        $path = $p.MainModule.FileName
        if (!$path) { $uncertain = $true }
        if ($path -match '${codexPackage.source}') {
          if ($Identity) { return @{ Id = $p.Id; Path = $path } }
          return 'running'
        }
      } catch { $uncertain = $true } finally { $p.Dispose() }
    }
  }
  if ($uncertain) { return 'unknown' }
  return 'offline'
}
`

// Only executable discovery needs the Store registration. Status checks never
// import the Appx module or send paths and PIDs back to the caller.
export function storeWindow() {
  const script = windowsWindow + `
$app = Get-CodexWindow -Identity
if ($app -is [hashtable]) {
  Import-Module ($PSHOME + '\\Modules\\Appx\\Appx.psd1')
  $package = Get-AppxPackage -Name 'OpenAI.Codex'
  $root = [IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName($app.Path))
  if ($package.PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0' -and
      $package.SignatureKind -eq 'Store' -and $package.Status -eq 'Ok' -and
      $package.InstallLocation -eq $root) {
    [Console]::Write("$($app.Id)|$($app.Path)")
  }
}`
  const out = execFileSync(powershell(), ['-NoProfile', '-NonInteractive', '-Command', script],
    { timeout: 3500, maxBuffer: 2048, encoding: 'utf8', windowsHide: true, stdio: ['ignore','pipe','ignore'] })
  const [id, path] = out.split('|')
  if (/^[1-9]\d{0,9}$/.test(id) && codexPackage.test(path)) return { pid: Number(id), path }
}

const windowsScript = windowsWindow + `
while ($null -ne [Console]::ReadLine()) {
  try { [Console]::WriteLine((Get-CodexWindow)) }
  catch { [Console]::WriteLine('unknown') }
}
`

// Reuse a read-only PowerShell helper while the page is polling. The pipe
// carries one blank line per check and a status word, never process details.
function windowsProbe(launch) {
  let worker, idle, answer
  function close() {
    clearTimeout(idle)
    worker?.stdin.end()
    worker = null
    answer?.('unknown')
  }
  function read() {
    clearTimeout(idle)
    if (!worker) {
      const child = launch(powershell(), ['-NoProfile', '-NonInteractive', '-Command', windowsScript],
        { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'ignore'] })
      worker = child
      const stop = () => { if (worker === child) close() }
      const lines = createInterface({ input: child.stdout })
      child.on('error', stop)
      child.stdin.on('error', stop)
      lines.on('error', stop)
      lines.on('close', stop)
      lines.on('line', value => { if (worker === child) answer?.(value) })
    }
    return new Promise(resolve => {
      const deadline = setTimeout(close, 3500)
      answer = value => {
        clearTimeout(deadline)
        answer = null
        if (worker) idle = setTimeout(close, 15000).unref()
        resolve(value)
      }
      worker.stdin.write('\n')
    })
  }
  return Object.assign(read, { close })
}

const macScript = `
ObjC.import('AppKit')
var apps = $.NSWorkspace.sharedWorkspace.runningApplications
var state = 'offline'
for (var i = 0; i < apps.count; i++) {
  var app = apps.objectAtIndex(i)
  if (app.activationPolicy !== 0 || ObjC.unwrap(app.bundleURL.lastPathComponent) !== 'Codex.app') continue
  var name = ObjC.unwrap(app.executableURL.lastPathComponent)
  state = name === 'Codex' || name === 'ChatGPT' ? 'running' : 'unknown'
  break
}
state
`

export function desktopProbe(platform = process.platform, launch = spawn) {
  if (platform === 'win32') return windowsProbe(launch)
  if (platform === 'darwin') return async () => {
    const result = await promisify(execFile)('/usr/bin/osascript', ['-l', 'JavaScript', '-e', macScript],
      { timeout: 3500, maxBuffer: 1024 })
    return result.stdout.trim()
  }
  return () => 'unknown'
}

const freshMs = 60000, checkMs = 25000, retryMs = 10000

// A reconnect can stop waiting without cancelling the probe other readers share.
async function waitFor(promise, signal) {
  if (!signal) return promise
  signal.throwIfAborted()
  const cancelled = Promise.withResolvers()
  const abort = () => cancelled.reject(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  try { return await Promise.race([promise, cancelled.promise]) }
  finally { signal.removeEventListener('abort', abort) }
}

export function createHealth(codex, { session, models, desktop = desktopProbe(), now = Date.now }) {
  if (typeof session !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(session)) {
    throw Error('配对会话无效。')
  }
  const failed = new Set()
  let cli = 'unknown', ids = [], checked, lastTime, pending, job, manual, manualScope
  let closed = false, recheck = false

  function store(list, status, time) {
    checked = time
    recheck = !!(job?.recheck || manual?.recheck)
    const choices = provider.choices(list)
    ids = choices.length && provider.recognize(list) ? [provider.automaticModel, ...choices] : []
    cli = ids.length ? 'ready' : status
    if (ids.length) {
      for (const model of failed) if (!ids.includes(model)) failed.delete(model)
    }
  }

  function cancel(reason) {
    const previous = job
    job = null
    previous?.controller.abort(reason)
  }

  function invalidate() {
    manual = null
    manualScope?.abort()
    manualScope = null
    cancel()
  }

  function expire(time) {
    const deadline = job.started + checkMs
    cancel(new DOMException('Codex 模型列表读取超时。', 'TimeoutError'))
    store(null, 'unknown', Math.min(deadline, time))
  }

  // Timers may not run while the computer sleeps. Check the wall clock on
  // both entry and completion so a pre-sleep result cannot renew the cache.
  function clock() {
    const time = now()
    if (time < lastTime) {
      invalidate()
      store(null, 'unknown', undefined)
    } else {
      if (job && time - job.started >= checkMs) expire(time)
      if (manual && time - manual.started >= checkMs) {
        store(null, 'unknown', manual.started + checkMs)
        manual = null
      }
    }
    lastTime = time
    return time
  }

  function record(list, status = 'offline') {
    cancel()
    store(list, status, clock())
  }
  if (models?.length) record(models)

  async function joinManual(request, signal) {
    request.readers++
    try {
      return await waitFor(request.promise, signal)
    } finally {
      request.readers--
      if (!request.readers && signal?.aborted) request.controller.abort(signal.reason)
    }
  }

  // Explicit /models requests may also sync a workspace. Keep that behavior
  // and let health checks reuse their result without starting a second CLI.
  async function requestModels(signal) {
    signal.throwIfAborted()
    if (closed) throw new DOMException('连接已关闭。', 'AbortError')
    const started = clock()
    codex.syncWorkspace?.()
    if (job && !codex.healthModels) return waitFor(job.promise, signal)
    manualScope ??= new AbortController()
    const request = { started, controller: new AbortController(), readers: 0 }
    manual = request
    const scope = AbortSignal.any([request.controller.signal, manualScope.signal, AbortSignal.timeout(checkMs)])
    request.promise = loadManual(request, scope)
    return joinManual(request, signal)
  }

  async function loadManual(request, signal) {
    try {
      const list = await waitFor(codex.models(signal), signal)
      signal.throwIfAborted()
      const elapsed = clock() - request.started
      signal.throwIfAborted()
      if (elapsed < 0 || elapsed >= checkMs) throw new DOMException('Codex 请求超时。', 'TimeoutError')
      if (manual === request) record(list)
      return list
    } catch (error) {
      if (manual === request && error?.name !== 'AbortError') {
        record(null, error?.name === 'TimeoutError' ? 'unknown' : 'offline')
      }
      throw error
    } finally {
      if (manual === request) manual = null
    }
  }

  async function load(current) {
    const { signal } = current.controller
    const timer = setTimeout(() => {
      if (job === current) expire(now())
    }, checkMs).unref()
    try {
      // Let the HTTP health response leave before even resolving the CLI binary.
      await nextTurn()
      signal.throwIfAborted()
      const read = codex.healthModels ?? codex.models
      const list = await waitFor(read.call(codex, signal), signal)
      signal.throwIfAborted()
      const time = clock()
      signal.throwIfAborted()
      if (!provider.recognize(list) || !provider.choices(list).length) {
        throw new BridgeError(502, 'Codex 没有返回可用模型。')
      }
      store(list, 'ready', time)
      return list
    } catch (error) {
      if (job === current) {
        const time = clock()
        if (job === current) store(null, error?.name === 'TimeoutError' ? 'unknown' : 'offline', time)
      }
      throw signal.aborted ? signal.reason : error
    } finally {
      clearTimeout(timer)
      if (job === current) job = null
    }
  }

  async function refreshModels(signal) {
    signal?.throwIfAborted()
    if (closed) throw new DOMException('连接已关闭。', 'AbortError')
    const time = clock()
    if (manual && !manual.controller.signal.aborted) return joinManual(manual, signal)
    if (!job) {
      job = { controller: new AbortController(), started: time }
      job.promise = load(job)
    }
    return waitFor(job.promise, signal)
  }

  async function snapshot() {
    const state = await Promise.resolve().then(() => closed ? 'unknown' : desktop()).catch(() => 'unknown')
    const gui = ['running', 'offline'].includes(state) ? state : 'unknown'
    const header = ['fdunav-health-v1', 'session-' + session, 'desktop-' + gui]
    if (closed) return [...header, 'cli-unknown']
    if (codex.desktopBound?.() && gui !== 'running') {
      invalidate()
      store(null, 'unknown', undefined)
      return [...header, 'cli-' + gui]
    }

    const time = clock()
    const age = time - checked
    if (!manual && !job && (recheck || checked === undefined || age >= (cli === 'ready' ? freshMs : retryMs))) {
      void refreshModels().catch(() => {})
    }
    // Only previously verified models get a bounded grace period during a
    // refresh. A cold start, a long sleep or a failed check needs new evidence.
    if (cli !== 'ready' || age >= freshMs + checkMs) {
      return [...header, job || manual ? 'cli-checking' : 'cli-' + cli]
    }
    return [...header, 'cli-ready',
      ...ids.map(id => 'model-' + id), ...ids.filter(id => failed.has(id)).map(id => 'failed-' + id)]
  }

  return {
    read() {
      pending ??= snapshot().finally(() => { pending = null })
      return pending
    },
    record,
    requestModels,
    refreshModels,
    chat(model, error) {
      if (!error) {
        failed.delete(model)
        if (ids.includes(model)) return
      } else if (ids.includes(model)) failed.add(model)
      if (job) job.recheck = true
      if (manual) manual.recheck = true
      recheck = true
    },
    close() {
      closed = true
      invalidate()
      desktop.close?.()
    }
  }
}
