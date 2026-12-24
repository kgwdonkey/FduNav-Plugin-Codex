// Local integration via FduNav's documented CLI. All JSON inputs travel over stdin.
import { execFile, execFileSync, spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { tmpdir, homedir } from 'node:os'
import { isDeepStrictEqual, promisify } from 'node:util'
import { id, version, bridgeKey, provider, manifest } from '../profile.mjs'
import { powershell } from './workspace.mjs'
import assets from '../files.json' with { type:'json' }

const exec = promisify(execFile)
export const pathDirs = () => (process.env.PATH ?? '').split(delimiter).filter(isAbsolute)
export const macResources = ['/Applications', join(homedir(), 'Applications')]
  .map(base => join(base, 'FduNav.app', 'Contents', 'Resources'))

function windowsPackage(dir) {
  if (!isAbsolute(dir)) return
  const app = join(dir, 'FduNav.exe')
  if (existsSync(app) && existsSync(join(dir, 'resources', 'app.asar')) && existsSync(join(dir, 'bin', 'fdunav.cmd'))) {
    // The installed fdunav.cmd entry point, without cmd.exe or shell interpolation.
    return { app, command: [app, join(dir, 'resources', 'app.asar', 'bin', 'fdunav.cjs')], electron: true }
  }
}

function runningPackage(expected) {
  const windowOnly = process.versions.electron ? 'Where-Object { $_.MainWindowHandle -ne 0 } | ' : ''
  const script = [
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '$session = [System.Diagnostics.Process]::GetCurrentProcess().SessionId',
    'Get-Process -Name FduNav -ErrorAction SilentlyContinue | Where-Object SessionId -eq $session | ' +
      windowOnly + 'Select-Object Id,Path | ConvertTo-Json -Compress'
  ].join('; ')
  try {
    const output = execFileSync(powershell(), ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, encoding: 'utf8', timeout: 3500, stdio: ['ignore', 'pipe', 'ignore'] })
    const apps = [JSON.parse(output)].flat().filter(p => p.Id !== process.pid && p.Path && isAbsolute(p.Path) &&
      (!expected || p.Path.toLowerCase() === expected.toLowerCase()))
    if (new Set(apps.map(p => p.Path)).size !== 1) return
    const target = windowsPackage(dirname(apps[0].Path))
    if (target) return { ...target, pids: apps.map(p => p.Id) }
  } catch {}
}

function alive(pid) {
  try { process.kill(pid, 0); return true } catch { return false }
}

function macProcesses() {
  try {
    return execFileSync('/usr/bin/pgrep', ['-x', '-u', String(process.getuid()), 'FduNav'],
      { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] })
      .trim().split(/\s+/).map(Number).filter(pid => pid > 0 && pid !== process.pid)
  } catch { return [] }
}

function installed() {
  const override = process.env.FDUNAV_CLI_BIN
  if (override) {
    if (!isAbsolute(override) || !existsSync(override)) throw Error('找不到指定的 FduNav CLI。')
    if (process.platform === 'win32' && /[\\/]bin[\\/]fdunav\.cmd$/i.test(override)) {
      const target = windowsPackage(resolve(override, '../..'))
      if (!target) throw Error('请检查 FduNav 安装目录。')
      return target
    }
    return { command: override.endsWith('.js') || override.endsWith('.mjs') ? [process.execPath, override] : [override] }
  }
  if (process.platform === 'win32') {
    if (process.env.FDUNAV_INSTALL_DIR) {
      const target = windowsPackage(process.env.FDUNAV_INSTALL_DIR)
      if (!target) throw Error('请将 FDUNAV_INSTALL_DIR 设为 FduNav.exe 所在的安装目录。')
      return target
    }
    const dirs = pathDirs().map(dir => resolve(dir, '..'))
    if (process.env.LOCALAPPDATA) dirs.push(join(process.env.LOCALAPPDATA, 'Programs', 'FduNav'))
    if (process.env.ProgramFiles) dirs.push(join(process.env.ProgramFiles, 'FduNav'))
    for (const dir of dirs) {
      const target = windowsPackage(dir)
      if (target) return target
    }
    return runningPackage()
  } else {
    const dirs = [...pathDirs(), ...macResources.map(res => join(res, 'bin'))]
    for (const dir of dirs) {
      const cmd = join(dir, 'fdunav')
      if (!existsSync(cmd)) continue
      const app = resolve(dirname(realpathSync(cmd)), '../../MacOS/FduNav')
      return { command: [cmd], app: existsSync(app) ? app : undefined }
    }
  }
}

export function desktop({ signal, timeout = 45000, requireRunning = false } = {}) {
  const target = requireRunning && process.platform === 'win32' && !process.env.FDUNAV_CLI_BIN &&
    !process.env.FDUNAV_INSTALL_DIR ? runningPackage() : installed()
  if (!target) return
  const [file, ...prefix] = target.command
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  if (target.electron) {
    env.ELECTRON_RUN_AS_NODE = '1'
    env.ELECTRON_NO_ATTACH_CONSOLE = '1'
  }
  async function call(module, method, input) {
    signal?.throwIfAborted()
    if (requireRunning && target.app && !target.pids?.some(alive)) {
      target.pids = target.electron ? runningPackage(target.app)?.pids : macProcesses()
      if (!target.pids?.length) throw Error('请先打开 FduNav。')
    }
    const args = [...prefix, module, method]
    if (input !== undefined) args.push('--stdin')
    let out
    try {
      const work = exec(file, args, { env, signal, windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 })
      work.child.stdin.on('error', () => {})
      work.child.stdin.end(input === undefined ? '' : JSON.stringify(input))
      out = (await work).stdout
    } catch (error) {
      signal?.throwIfAborted()
      out = error.stdout
    }
    let result
    try { result = JSON.parse(out) } catch { throw Error('FduNav 未响应，请检查桌面版安装或更新后重试。') }
    if (!result.ok) {
      // Only forward this known transient host state, never raw CLI output.
      if (module === 'llm' && method === 'models' && result.error === '正在获取模型，请等待完成。') {
        throw Error('正在获取模型，请等待完成。')
      }
      throw Error('FduNav 操作失败（' + module + ' ' + method + '）。请查看宿主设置。')
    }
    return result.data
  }
  return {
    plugins: (name, data) => call('plugins', name, data),
    llm: (name, data) => call('llm', name === 'setEnabled' ? 'set-enabled' : name, data),
    read: key => call('plugins', 'storage-get', { id, key }),
    write: (key, value) => call('plugins', 'storage-set', { id, key, value }),
    async open() {
      if (!target.app) return
      const guiEnv = { ...process.env }
      delete guiEnv.ELECTRON_RUN_AS_NODE
      delete guiEnv.ELECTRON_NO_ATTACH_CONSOLE
      const child = spawn(target.app, [], { detached: true, stdio: 'ignore', env: guiEnv })
      child.on('error', () => console.error('请手动打开 FduNav。'))
      child.unref()
    }
  }
}

// Auto-upgrade a known major version, never downgrade or replace an unrecognized release.
export function compatibleUpgrade(from, to) {
  const parse = v => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v) && v.split('.').map(Number)
  const a = parse(from), b = parse(to)
  return !!a && !!b && a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && a[2] <= b[2]))
}

export function matchesPage(page, { allowPrevious = false } = {}) {
  if (page?.id !== id || page.apiVersion !== manifest.apiVersion || !Array.isArray(page.permissions) ||
      !isDeepStrictEqual(page.views, manifest.views) || page.pages?.length || page.operations ||
      page.hostPermissions?.length || page.accessPermissions?.length ||
      (page.nativeHelper && !isDeepStrictEqual(page.nativeHelper, manifest.nativeHelper))) return false
  // A user can replace the external helper before updating the installed UI.
  // Older pages retain their exact permission set. Wake probes require the current version.
  if (allowPrevious && page.version === '1.3.1') {
    return isDeepStrictEqual(page.permissions, ['llm']) && !page.widgets?.length
  }
  const compatible = page.version === version || (allowPrevious && ['1.4.0','1.4.1','1.5.0','1.6.0'].includes(page.version))
  return compatible && isDeepStrictEqual(page.permissions.toSorted(), manifest.permissions.toSorted()) &&
    isDeepStrictEqual(page.widgets, manifest.widgets)
}

export async function installPage(client, consent = async () => false) {
  async function inspect() {
    const state = await client.plugins('get')
    if (state.safeMode) throw Error('FduNav 当前为安全模式，请退出安全模式后重试。')
    return state.installed.find(p => p.manifest.id === id)
  }
  const old = await inspect()
  if (old && !compatibleUpgrade(old.manifest.version,version)) throw Error('检测到其他版本的「' + manifest.name + '」，已保留原安装。')
  const changed = '插件版本或权限声明不一致，请在 FduNav 插件管理中检查安装。'
  if (old?.manifest.version === version && !matchesPage(old.manifest)) throw Error(changed)
  if (old?.enabled && old.manifest.version === version) return
  const action = !old ? '安装并启用' : old.manifest.version === version ? '启用' : '更新并启用'
  if (!await consent('允许' + action + '「' + manifest.name + '」并授予 LLM 设置和桌面组件权限？\n插件将替换「设置 → LLM」页面，并提供独立的桌面组件入口。')) {
    throw Error(old && !old.enabled ? '已保留禁用状态。' : '已取消操作，未更改插件。')
  }
  if (old?.manifest.version !== version) {
    // Never give the host a user folder (e.g. Downloads) as a plugin directory.
    const staging = await mkdtemp(join(tmpdir(), 'fdunav-plugin-'))
    try {
      for (const name of [...assets.page, manifest.nativeHelper.entry]) {
        if (!/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*(?:\/[a-z0-9_-]+(?:\.[a-z0-9_-]+)*)*$/i.test(name)) throw Error('无效的插件文件名。')
        await mkdir(dirname(join(staging,name)),{recursive:true})
        await copyFile(new URL('../' + name, import.meta.url), join(staging, name))
      }
      await client.plugins('install-directory', staging)
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  }
  const current = await inspect()
  if (!matchesPage(current?.manifest)) throw Error(changed)
  if (!current.enabled) await client.plugins('set-enabled', { id, enabled: true })
}

export async function publishPair(client, address, models, workspace, session, managedByHelper = false) {
  const pair = { protocol:1, transport:provider.transport, capabilities:provider.capabilities,
    address, version, models, workspace, session }
  if (managedByHelper) pair.managedByHelper = true
  await client.write(bridgeKey, pair)
  return pair
}
