import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { readFile, realpath, stat, writeFile, rename, unlink } from 'node:fs/promises'
import { isAbsolute, join, basename, parse } from 'node:path'
import { folderKey } from '../profile.mjs'

const run = promisify(execFile)
export const powershell = () => join(process.env.SystemRoot || 'C:\\Windows', 'System32',
  'WindowsPowerShell', 'v1.0', 'powershell.exe')

async function pickFolder(signal) {
  const options = { signal, timeout: 90000, windowsHide: true, encoding: 'utf8' }
  try {
    if (process.platform === 'win32') {
      const script = [
        'Add-Type -AssemblyName System.Windows.Forms',
        '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
        '$picker = New-Object System.Windows.Forms.FolderBrowserDialog',
        '$picker.Description = "FduNav Codex - 选择可信任的工作区"',
        '$picker.ShowNewFolderButton = $false',
        'if ($picker.ShowDialog() -eq "OK") { [Console]::Write($picker.SelectedPath) }',
        '$picker.Dispose()'
      ].join('; ')
      return (await run(powershell(), ['-NoProfile', '-STA', '-Command', script], options)).stdout
    }
    if (process.platform === 'darwin') {
      const code = 'POSIX path of (choose folder with prompt "选择可信任的 Codex 工作区")'
      return (await run('/usr/bin/osascript', ['-e', code], options)).stdout.trimEnd()
    }
    return (await run('zenity', ['--file-selection', '--directory', '--title=选择可信任的 Codex 工作区'], options)).stdout.trimEnd()
  } catch (error) {
    if (error.code === 1 && (error.stderr?.includes('-128') || !error.stderr)) return ''
    throw Error('系统文件夹选择器不可用，可在启动时用 --workspace 指定目录。')
  }
}

// The active path is chosen on the desktop. Neither HTTP bodies nor chat text can supply paths.
export async function workspaces(home, temporary, picker = pickFolder) {
  const file = join(home, 'workspace.json')
  let selected = '', missing = false, handled, chooser, revision = 0, pending = Promise.resolve()
  async function valid(path) {
    if (typeof path !== 'string' || !isAbsolute(path) || /[\r\n\0]/.test(path) ||
        (process.platform === 'win32' && /^[/\\]{2}/.test(path))) throw Error('请使用本机文件夹。')
    const dir = await realpath(path)
    if (!(await stat(dir)).isDirectory()) throw Error('无效的工作区。')
    return dir
  }
  try {
    const config = JSON.parse(await readFile(file, 'utf8'))
    selected = await valid(config.directory)
  } catch (error) {
    if (error.code !== 'ENOENT') missing = true
    else if (error.path !== file) missing = true
  }
  async function current() {
    while (selected) {
      const directory = selected
      try {
        if (await valid(directory) === directory && selected === directory) return directory
      } catch {}
      if (selected !== directory) continue
      selected = ''
      missing = true
    }
    return temporary
  }
  function info() {
    return { name: selected ? basename(selected) || parse(selected).root : '', missing }
  }
  async function choose(path) {
    if (path === null) {
      await unlink(file).catch(e => { if (e.code !== 'ENOENT') throw e })
      selected = ''
    } else {
      const directory = await valid(path)
      const staging = file + '.' + randomUUID()
      await writeFile(staging, JSON.stringify({ directory }), { mode: 0o600, flag: 'wx' })
      await rename(staging, file)
      selected = directory
    }
    missing = false
  }
  // Only a fresh request from our plugin's own storage may open the native dialog.
  async function sync(client, session, signal) {
    if (signal?.aborted) return
    const check = ++revision
    const entry = await client.read(folderKey)
    if (signal?.aborted || check !== revision || !entry || entry.session !== session || entry.nonce === handled ||
        !/^[a-f0-9-]{36}$/.test(entry.nonce) || !Number.isSafeInteger(entry.time) ||
        Math.abs(Date.now() - entry.time) > 20000 || !['pick', 'reset'].includes(entry.action)) return
    handled = entry.nonce
    chooser?.abort()
    chooser = new AbortController()
    const scope = signal ? AbortSignal.any([signal, chooser.signal]) : chooser.signal
    const task = pending.then(() => respond(client, entry, scope))
    pending = task.catch(() => {})
    return task
  }
  async function respond(client, entry, signal) {
    if (signal.aborted || Math.abs(Date.now() - entry.time) > 20000) return
    const reply = { nonce: entry.nonce }
    const failure = '未能打开或保存所选文件夹，请检查访问权限。'
    let path
    try {
      path = entry.action === 'reset' ? null : await picker(signal)
    } catch {
      reply.error = failure
    }
    if (signal.aborted) return
    const fresh = await client.read(folderKey)
    if (signal.aborted || fresh?.nonce !== entry.nonce || fresh.session !== entry.session || fresh.action !== entry.action ||
        Math.abs(Date.now() - entry.time) > 100000) return
    if (path === '') reply.cancelled = true
    else if (!reply.error) {
      try { await choose(path) } catch { reply.error = failure }
    }
    if (signal.aborted) return
    await client.write(folderKey, { ...reply, workspace: info() })
    return !reply.error && !reply.cancelled
  }
  return { current, info, choose, sync }
}
