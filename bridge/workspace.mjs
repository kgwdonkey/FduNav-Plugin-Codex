import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { readFile, realpath, stat, writeFile, rename, unlink } from 'node:fs/promises'
import { isAbsolute, join, basename, parse } from 'node:path'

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
    throw Error('系统文件夹选择器不可用，请检查本机访问权限。')
  }
}

// The active path is chosen on the desktop. Neither HTTP bodies nor chat text can supply paths.
export async function workspaces(home, temporary, picker = pickFolder) {
  const file = join(home, 'workspace.json')
  let selected = '', missing = false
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
  async function select(action, signal) {
    if (action !== 'pick' && action !== 'reset') throw Error('工作区操作无效。')
    signal.throwIfAborted()
    const path = action === 'pick' ? await picker(signal) : null
    signal.throwIfAborted()
    if (path === '') return
    if (action === 'pick' && typeof path !== 'string') throw Error('请选择本机工作区。')
    if (path === null) {
      await unlink(file).catch(e => { if (e.code !== 'ENOENT') throw e })
      selected = ''
    } else {
      const directory = await valid(path)
      await savePreference(file, {directory}, signal)
      selected = directory
    }
    missing = false
  }
  return { current, info, select }
}

export async function savePreference(file, data, signal) {
  const staging = file + '.' + randomUUID()
  try {
    await writeFile(staging, JSON.stringify(data), { mode: 0o600, flag: 'wx', signal })
    signal.throwIfAborted()
    await rename(staging, file)
  } finally {
    await unlink(staging).catch(()=>{})
  }
}
