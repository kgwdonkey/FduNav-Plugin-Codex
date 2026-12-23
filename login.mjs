// Migration tool for the opt-in Windows shortcut from versions 1.4.x.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const action = process.argv[2] ?? 'status'
if (process.platform !== 'win32' || process.versions.electron || !['disable','status'].includes(action)) {
  console.error('助手已改为在 FduNav 内按需启动。旧版 Windows 登录项可用 node login.mjs status 检查，或用 node login.mjs disable 删除。')
  process.exitCode = 1
} else {
  const script = `
$ErrorActionPreference = 'Stop'
$folder = [Environment]::GetFolderPath('Startup')
if (-not $folder) { throw 'No Startup folder' }
$link = Join-Path $folder 'FduNav Codex Helper.lnk'
if (-not (Test-Path -LiteralPath $link -PathType Leaf)) {
  [Console]::Write('absent')
  exit 0
}
if ((Get-Item -LiteralPath $link -Force).LinkType) { throw 'Unexpected link' }
$entry = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
if ($entry.Description -ne 'FduNav Codex Helper (local.fdunav.codex)' -or
    (Split-Path -Leaf $entry.TargetPath) -ne 'node.exe' -or
    (Split-Path -Leaf $entry.Arguments.Trim('"')) -ne 'fdunav-codex-helper.cjs') {
  throw 'Unrecognized shortcut'
}
if ($env:FDU_LOGIN_ACTION -eq 'disable') {
  Remove-Item -LiteralPath $link
  if (Test-Path -LiteralPath $link) { throw 'Could not remove shortcut' }
  [Console]::Write('removed')
} else { [Console]::Write('present') }
`
  try {
    const state = execFileSync(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', script], {
        env: { ...process.env, FDU_LOGIN_ACTION: action },
        encoding: 'utf8', windowsHide: true, timeout: 10000, stdio: ['ignore','pipe','pipe']
      }).trim()
    console.log(state === 'present' ? '检测到旧版登录启动项。运行 node login.mjs disable 可删除。' :
      state === 'removed' ? '已移除旧版助手的登录启动项。' : '未设置登录启动。')
  } catch {
    console.error('无法确认或移除旧版快捷方式。请检查 Windows 启动文件夹中的同名文件。')
    process.exitCode = 1
  }
}
