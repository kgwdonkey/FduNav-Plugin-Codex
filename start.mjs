import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rmdir, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createCodex } from './bridge/codex.mjs'
import { createBridge } from './bridge/http.mjs'
import { BridgeError } from './bridge/protocol.mjs'

async function localPairing() {
  const dir = join(homedir(), '.fdunav-codex')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, 'pairing')
  try {
    await writeFile(file, randomBytes(16).toString('hex'), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  const id = (await readFile(file, 'utf8')).trim()
  if (!/^[0-9a-f]{32}$/.test(id)) throw new BridgeError(500, '~/.fdunav-codex/pairing 文件损坏。请将它移走后重试。')
  return id
}

async function main() {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new BridgeError(500, '请先安装 Node.js 22 或 24。')
  const port = Number(process.env.FDUNAV_CODEX_PORT ?? 46357)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new BridgeError(500, '端口应在 1024 至 65535 之间。')
  const cwd = await mkdtemp(join(tmpdir(), 'fdunav-codex-'))
  try {
    const codex = createCodex(cwd)
    console.log('正在检查本机 Codex CLI 的 ChatGPT 登录和模型列表…')
    const models = await codex.models(AbortSignal.timeout(25000))
    const pairing = await localPairing()
    const server = createBridge(codex, pairing, message => console.error(message))
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    console.log('已读取 ' + (models.length - 1) + ' 个模型。请在 FduNav 的「Codex 连接」页粘贴本机地址。')
    console.log('\nhttp://127.0.0.1:' + port + '/' + pairing + '/v1\n')
    console.log('请勿分享此地址。使用期间请保留本窗口，按 Ctrl+C 停止。')
    const stop = () => {
      server.close()
      server.closeAllConnections()
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    await once(server, 'close')
  } finally {
    await rmdir(cwd).catch(() => {})
  }
}

main().catch(error => {
  if (error instanceof BridgeError) console.error(error.message)
  else if (error.code === 'EADDRINUSE') console.error('端口已占用。请检查是否已启动，或设置 FDUNAV_CODEX_PORT。')
  else if (error.name === 'TimeoutError') console.error('Codex 启动超时，请检查网络和登录状态。')
  else console.error('启动失败，请检查 Node.js、Codex CLI 和用户目录权限。', error.code ?? '')
  process.exitCode = 1
})
