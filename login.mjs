// Opt-in, per-user Windows Startup shortcut. Only the waiting helper is started.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const action = process.argv[2] ?? 'status'
const file = fileURLToPath(new URL('./fdunav-codex-helper.cjs', import.meta.url))
if (process.platform !== 'win32' || process.versions.electron || !['enable','disable','status'].includes(action)) {
  console.error('在 Windows 使用 Node.js 22 或更高版本运行 node login.mjs enable、disable 或 status。')
  process.exit(1)
}
if (action === 'enable' && (!existsSync(file) || Number(process.versions.node.split('.')[0]) < 22)) {
  console.error('请使用 Node.js 22 或更高版本，保持安装包完整并先解压。')
  process.exit(1)
}
const script = `
$ErrorActionPreference = 'Stop'
$folder = [Environment]::GetFolderPath('Startup')
if (-not $folder) { throw 'No Startup folder' }
$link = Join-Path $folder 'FduNav Codex Helper.lnk'
$owner = 'FduNav Codex Helper (local.fdunav.codex)'
$shell = New-Object -ComObject WScript.Shell
$entry = $shell.CreateShortcut($link)
$exists = Test-Path -LiteralPath $link -PathType Leaf
if ($exists -and $entry.Description -ne $owner) { throw 'Name collision' }
if ($env:FDU_LOGIN_ACTION -eq 'disable') {
  if ($exists) { Remove-Item -LiteralPath $link }
  [Console]::Write('disabled')
  exit 0
}
$arg = '"' + $env:FDU_LOGIN_FILE + '"'
if ($env:FDU_LOGIN_ACTION -eq 'enable') {
  $entry.TargetPath = $env:FDU_LOGIN_NODE
  $entry.Arguments = $arg
  $entry.Description = $owner
  $entry.WorkingDirectory = Split-Path -LiteralPath $env:FDU_LOGIN_FILE
  $entry.WindowStyle = 7
  $entry.Save()
  $entry = $shell.CreateShortcut($link)
} elseif (-not $exists) {
  [Console]::Write('disabled')
  exit 0
}
if ($entry.TargetPath -eq $env:FDU_LOGIN_NODE -and $entry.Arguments -eq $arg) {
  [Console]::Write('enabled')
} else { [Console]::Write('other') }
`
try {
  const state = execFileSync(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, FDU_LOGIN_NODE: process.execPath, FDU_LOGIN_ACTION: action, FDU_LOGIN_FILE: file },
      encoding: 'utf8', windowsHide: true, timeout: 10000, stdio: ['ignore','pipe','pipe']
    }).trim()
  if (action === 'enable' && state !== 'enabled') throw Error('Verification failed')
  console.log(state === 'enabled' ? '已设置本机助手随当前用户登录待命。请在 FduNav 手动启动连接。' :
    state === 'disabled' ? '未设置登录待命。' : '登录项指向其他版本，运行 node login.mjs enable 可更新。')
} catch {
  console.error('无法核对 FduNav Codex Helper 快捷方式，请检查当前用户的启动文件夹及同名文件。')
  process.exitCode = 1
}
