import { spawn, execFile, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { provider } from '../profile.mjs'
import { powershell } from './workspace.mjs'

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

export function createHealth(codex, { session, models, desktop = desktopProbe(), now = Date.now }) {
  if (typeof session !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(session)) {
    throw Error('配对会话无效。')
  }
  const stopped = new AbortController()
  const failed = new Set()
  let cli = 'unknown', ids = [], checked, revision = 0, pending

  function record(list, status = 'offline') {
    revision++
    checked = now()
    const choices = provider.choices(list)
    ids = choices.length && provider.recognize(list) ? [provider.automaticModel, ...choices] : []
    cli = ids.length ? 'ready' : status
    if (ids.length) {
      for (const model of failed) if (!ids.includes(model)) failed.delete(model)
    }
  }
  if (models) record(models)

  async function refresh() {
    const age = now() - checked
    if (age >= 0 && age < (cli === 'ready' ? 60000 : 10000)) return
    const start = revision
    const signal = AbortSignal.any([stopped.signal, AbortSignal.timeout(3500)])
    try {
      // The launcher's normal /models handler also handles folder requests.
      // Only the dedicated, read-only account/catalog call is used here.
      signal.throwIfAborted()
      const list = await Promise.race([
        (codex.healthModels ?? codex.models).call(codex, signal),
        once(signal, 'abort')
      ])
      signal.throwIfAborted()
      if (revision === start) record(list)
    } catch {
      if (revision === start) record(null, signal.aborted ? 'unknown' : 'offline')
    }
  }

  async function snapshot() {
    const bound = codex.desktopBound?.()
    const [state] = await Promise.all([Promise.resolve().then(desktop).catch(() => 'unknown'), !bound && refresh()])
    const gui = ['running', 'offline'].includes(state) ? state : 'unknown'
    const header = ['fdunav-health-v1', 'session-' + session, 'desktop-' + gui]
    if (bound && gui !== 'running') {
      checked = undefined
      return [...header, 'cli-' + gui]
    }
    if (bound) await refresh()
    return [...header, 'cli-' + cli,
      ...ids.map(id => 'model-' + id), ...ids.filter(id => failed.has(id)).map(id => 'failed-' + id)]
  }

  return {
    read() {
      pending ??= snapshot().finally(() => { pending = null })
      return pending
    },
    record,
    chat(model, error) {
      if (!error) {
        failed.delete(model)
        if (ids.includes(model)) return
      } else if (ids.includes(model)) failed.add(model)
      revision++
      checked = undefined
    },
    close() {
      stopped.abort()
      desktop.close?.()
    }
  }
}
