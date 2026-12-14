import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { installedBinary, downloadCli } from './download.mjs'
import { createInterface } from 'node:readline/promises'
import { executable } from './codex.mjs'
import { pathDirs } from './desktop.mjs'
import { powershell } from './workspace.mjs'
import { promisify } from 'node:util'

const gui = process.argv.includes('--desktop') && !process.env.FDUNAV_CLI_BIN && ['win32','darwin'].includes(process.platform)
export const canPrompt = process.stdin.isTTY || gui
const run = promisify(execFile)

export async function confirm(prompt) {
  if (gui) {
    try {
      if (process.platform === 'darwin') {
        const code = [
          'on run argv',
          'display dialog (item 1 of argv) with title "FduNav · Codex" buttons {"取消", "继续"} default button "继续" cancel button "取消"',
          'end run'
        ].join('\n')
        await run('/usr/bin/osascript', ['-e', code, prompt])
        return true
      }
      const script = 'Add-Type -AssemblyName System.Windows.Forms; ' +
        '[System.Windows.Forms.MessageBox]::Show($env:FDUNAV_DIALOG_TEXT, "FduNav · Codex", "OKCancel", "Information").ToString()'
      const result = await run(powershell(), ['-NoProfile', '-STA', '-Command', script],
        { windowsHide:true, env:{ ...process.env, FDUNAV_DIALOG_TEXT:prompt } })
      return result.stdout.trim() === 'OK'
    } catch (e) {
      if (e.stderr?.includes('-128')) return false
      if (!process.stdin.isTTY) return false
    }
  }
  if (!process.stdin.isTTY) return false
  const line = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = await line.question(prompt + '  [Y/n] ')
    return ['', 'y', 'yes'].includes(answer.trim().toLowerCase())
  } finally {
    line.close()
  }
}

async function interactive([file, ...prefix], args, cwd) {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (/^(OPENAI_API_KEY|CODEX_API_KEY|OPENAI_BASE_URL|OPENAI_API_BASE)$/i.test(key)) delete env[key]
  }
  await new Promise((ok, fail) => {
    const child = spawn(file, [...prefix, ...args], { stdio: 'inherit', cwd, env, shell: false })
    child.once('error', fail)
    child.once('exit', code => code === 0 ? ok() : fail(Error('安装或登录未完成。')))
  })
}

export async function prepareCli(home) {
  if (process.env.FDUNAV_CODEX_BIN) return
  const privateBin = installedBinary(home)
  if (existsSync(privateBin)) {
    process.env.FDUNAV_CODEX_BIN = privateBin
    return
  }
  if (process.platform === 'win32') {
    try { executable(); return } catch {}
  } else if (pathDirs().some(dir => existsSync(join(dir, 'codex')))) return
  if (!await confirm('未找到 Codex。下载官方 Codex CLI 0.177.4 到本插件的用户目录？约 150 MB。')) {
    throw Error('请先安装 Codex CLI。')
  }
  console.log('正在下载并校验官方 Codex CLI…')
  try {
    process.env.FDUNAV_CODEX_BIN = await downloadCli(home)
  } catch {
    throw Error('下载、校验或解压失败。可稍后重试，或自行安装官方 Codex CLI。')
  }
}

export async function listWithLogin(codex, cwd) {
  try {
    return await codex.models(AbortSignal.timeout(25000))
  } catch (error) {
    if (error.status !== 401 || !canPrompt) throw error
    console.log('请在官方 Codex 登录页选择 ChatGPT，完成后会自动继续。')
    await interactive(executable(), ['login'], cwd)
    return codex.models(AbortSignal.timeout(25000))
  }
}
