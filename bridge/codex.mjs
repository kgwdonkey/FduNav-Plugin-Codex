import { provider, version } from '../profile.mjs'
import { effortOptions, selectedEffort } from '../effort.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { delimiter, isAbsolute, win32 } from 'node:path'
import { createInterface } from 'node:readline'
import { BridgeError, defaultModel, modelPattern, instructions, toolCall, formatUsage } from './protocol.mjs'
import { codexPackage, storeWindow } from './health.mjs'

const disabled = ['shell_tool', 'apps', 'plugins', 'hooks', 'image_generation', 'memories',
  'multi_agent', 'multi_agent_v2', 'browser_use', 'computer_use', 'code_mode', 'js_repl', 'shell_snapshot',
  'view_image', 'tool_suggest']
const blockedItems = new Set([
  'commandExecution', 'fileChange', 'mcpToolCall', 'collabAgentToolCall', 'subAgentActivity',
  'webSearch', 'imageView', 'imageGeneration', 'hookPrompt'
])
const overrides = [
  'model_provider="openai"', 'web_search="disabled"', 'project_doc_max_bytes=0', 'notify=[]',
  'include_environment_context=false', 'include_apps_instructions=false',
  ...disabled.map(name => 'features.' + name + '=false')
]

function cliEnv() {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (/^(OPENAI_API_KEY|CODEX_API_KEY|OPENAI_BASE_URL|OPENAI_API_BASE|OSC7577_TOKEN|PROGRAM_RESUME_TOKEN|FDUNAV_CLI_TOKEN|FDUNAV_CLI_PORT|ELECTRON_RUN_AS_NODE)$/i.test(key)) delete env[key]
  }
  return env
}

function alive(pid) {
  // Signal zero checks that the verified window owner still exists, without sending a signal.
  try { return process.kill(pid, 0) } catch { return false }
}

export function storeCli(discover = storeWindow, canonical = realpathSync.native, run = execFileSync, running = alive) {
  let cached
  return () => {
    const age = cached && Date.now() - cached.checked
    if (cached && age >= 0 && age < 60000 && running(cached.pid)) {
      try {
        if (canonical(cached.file).toLowerCase() === cached.file.toLowerCase()) return cached.file
      } catch {}
    }
    cached = null
    let app
    try { app = discover() } catch {
      throw new BridgeError(503, '无法验证正在运行的 Codex 桌面版。请检查桌面版权限或单独安装官方 Codex CLI。')
    }
    if (!app || !codexPackage.test(app.path)) return
    const file = win32.join(win32.dirname(app.path), 'resources', 'codex.exe')
    try {
      if (canonical(file).toLowerCase() !== file.toLowerCase()) throw Error()
      const version = run(file, ['--version'], { cwd: win32.dirname(file), timeout: 2000, windowsHide: true, encoding: 'utf8',
        maxBuffer: 1024, stdio: ['ignore', 'pipe', 'ignore'], env: cliEnv() })
      if (!/^codex-cli \d+\./.test(version.trim()) || !running(app.pid)) throw Error()
      cached = { pid: app.pid, file, checked: Date.now() }
      return file
    } catch {
      throw new BridgeError(503, '无法运行 Codex 桌面版内置 CLI。请检查执行权限或单独安装官方 Codex CLI。')
    }
  }
}

const bundled = storeCli()

// The npm JS launcher starts a second, visible Windows console. Resolve its native CLI directly.
export function windowsCli(dirs, arch = process.arch, exists = existsSync) {
  const target = arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc'
  const pkg = arch === 'arm64' ? 'codex-win32-arm64' : 'codex-win32-x64'
  for (const dir of dirs) {
    if (!win32.isAbsolute(dir)) continue
    const exe = win32.join(dir, 'codex.exe')
    if (exists(exe)) return exe
    const scope = win32.join(dir, 'node_modules', '@openai')
    const root = win32.join(scope, 'codex')
    if (!exists(win32.join(root, 'bin', 'codex.js'))) continue
    for (const base of [win32.join(root, 'node_modules', '@openai', pkg), win32.join(scope, pkg), root]) {
      for (const bin of ['bin', 'codex']) {
        const file = win32.join(base, 'vendor', target, bin, 'codex.exe')
        if (exists(file)) return file
      }
    }
  }
}

export function executable(onBundle) {
  if (process.env.FDUNAV_CODEX_BIN) {
    const path = process.env.FDUNAV_CODEX_BIN
    if (!isAbsolute(path) || !existsSync(path)) throw new BridgeError(503, '请检查 FDUNAV_CODEX_BIN 的绝对路径。')
    return /\.[cm]?js$/i.test(path) ? [process.execPath, path] : [path]
  }
  if (process.platform !== 'win32') return ['codex']
  const local = windowsCli((process.env.PATH ?? '').split(delimiter))
  if (local) return [local]
  const file = bundled()
  if (file) {
    onBundle?.()
    return [file]
  }
  throw new BridgeError(503, '找不到 Codex CLI。请打开官方 Codex 桌面版，或运行 npm install -g @openai/codex 并重新打开终端。')
}

function startProcess(cwd, [file, ...args]) {
  const env = cliEnv()
  if (process.versions.electron && file === process.execPath && args.length) env.ELECTRON_RUN_AS_NODE = '1'
  return spawn(file, [...args, 'app-server', '--stdio', ...overrides.flatMap(v => ['-c', v])],
    { cwd, env, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'ignore'] })
}

function failure(stage) {
  return new BridgeError(502, 'Codex 在 ' + stage + ' 阶段失败。请检查 CLI 版本、网络、模型权限与额度。')
}

// One process and one ephemeral thread per request. No multiplexing of user data.
// Only the known result types are exposed, never stderr, raw RPC errors or account data.
async function session(cwd, signal, run, launch) {
  signal.throwIfAborted()
  let child
  try { child = launch(cwd) }
  catch (error) {
    if (error instanceof BridgeError) throw error
    throw new BridgeError(503, '无法启动 Codex，请检查 CLI 和本机权限。')
  }
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  const iterator = lines[Symbol.asyncIterator]()
  let sequence = 0
  let startupError = false
  const stop = () => {
    child.stdin.end()
    if (child.exitCode === null && !child.killed) child.kill()
    lines.close()
  }
  child.once('error', () => { startupError = true; lines.close() })
  child.stdin.on('error', () => lines.close())
  child.stdout.on('error', () => lines.close())
  signal.addEventListener('abort', stop, { once: true })

  async function receive(stage) {
    signal.throwIfAborted()
    const { value, done } = await iterator.next()
    signal.throwIfAborted()
    if (startupError) throw new BridgeError(503, '无法启动 Codex，请安装官方 CLI 并检查 PATH。')
    if (done || value.length > 8 * 1024 * 1024) throw failure(stage)
    try { return JSON.parse(value) } catch { throw failure(stage) }
  }
  function send(payload) {
    signal.throwIfAborted()
    child.stdin.write(JSON.stringify(payload) + '\n')
  }
  async function call(method, params) {
    const id = ++sequence
    send({ id, method, params })
    for (;;) {
      const msg = await receive(method)
      if (msg.method && msg.id != null) throw failure('意外的交互请求')
      if (msg.id !== id) continue
      if (msg.error || !msg.result) throw failure(method)
      return msg.result
    }
  }
  try {
    await call('initialize', {
      clientInfo: { name: 'fdunav_codex', title: 'FduNav Codex', version },
      capabilities: { experimentalApi: true }
    })
    send({ method: 'initialized' })
    const auth = await call('account/read', { refreshToken: false })
    if (!auth.account) throw new BridgeError(401, '请运行 codex login 并使用 ChatGPT 登录。')
    if (auth.account.type !== 'chatgpt') {
      throw new BridgeError(403, '请先执行 codex login 并选择 ChatGPT 登录。本程序不接受 API Key。')
    }
    return await run(call, receive)
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}

async function catalog(call) {
  const models = new Set()
  const efforts = {}
  let cursor = null, preferred, pages = 0
  do {
    if (++pages > 10) throw failure('读取模型列表')
    const result = await call('model/list', { limit: 100, cursor, includeHidden: false })
    if (!Array.isArray(result.data)) throw failure('读取模型列表')
    for (const item of result.data) {
      const name = item?.model || item?.id
      if (!item || item.hidden || typeof name !== 'string' || name === defaultModel || !modelPattern.test(name)) continue
      models.add(name)
      const levels = item.supportedReasoningEfforts
      const options = effortOptions(Array.isArray(levels) ? levels.map(entry => entry?.reasoningEffort) : null,
        item.defaultReasoningEffort)
      if (options) efforts[name] = options
      if (item.isDefault) preferred = name
    }
    cursor = result.nextCursor
  } while (cursor && models.size < 500)
  if (!models.size) throw failure('读取模型列表')
  return { models, efforts, preferred: models.has(provider.preferredModel) ? provider.preferredModel : preferred ?? models.values().next().value }
}

async function thread(call, request, model, cwd) {
  // Empty configuration tables are merged, so turn each configured MCP server off individually.
  const config = {}
  const current = (await call('config/read', { includeLayers: false })).config
  for (const name of Object.keys(current.mcp_servers ?? {})) {
    if (!/^[\w-]+$/.test(name)) throw failure('隔离 MCP 配置')
    config['mcp_servers.' + name + '.enabled'] = false
  }
  const settings = await call('thread/start', {
    model, modelProvider: 'openai', cwd, config, ephemeral: true, environments: [],
    approvalPolicy: 'never', sandbox: 'read-only',
    baseInstructions: instructions, developerInstructions: request.system || instructions,
    dynamicTools: request.dynamicTools
  })
  const id = settings.thread?.id
  if (!id || !settings.thread.ephemeral || settings.modelProvider !== 'openai' ||
      settings.approvalPolicy !== 'never' || settings.sandbox?.type !== 'readOnly' ||
      settings.sandbox.networkAccess !== false) throw failure('检查只读会话')
  const servers = await call('mcpServerStatus/list', { threadId: id, detail: 'toolsAndAuthOnly', limit: 200 })
  if (servers.nextCursor || servers.data.some(item => item.runtimeStatus !== 'disabled')) {
    throw new BridgeError(503, '无法隔离现有 MCP 服务，请用单独的 CODEX_HOME 登录 ChatGPT 后启动。')
  }
  if (request.history.length) {
    await call('thread/inject_items', { threadId: id, items: request.history })
  }
  return id
}

async function respond(receive, threadId, turnId, request, onDelta) {
  let text = '', usage
  const phases = new Map()
  for (;;) {
    const { method, params, id } = await receive('生成回复')
    if (id != null && method !== 'item/tool/call') throw failure('拒绝交互式授权')
    if (!params || params.threadId !== threadId || (params.turnId && params.turnId !== turnId)) continue
    if (method === 'item/tool/call' && id != null) {
      const call = toolCall(params, request.dynamicTools)
      // Ending the isolated process here prevents Codex from executing or resuming the tool.
      return { text, call, usage }
    }
    if (method === 'thread/tokenUsage/updated') usage = formatUsage(params.tokenUsage?.last)
    if (method === 'item/started' && blockedItems.has(params.item?.type)) {
      throw new BridgeError(502, '已中止意外的本机操作或外部工具请求。')
    }
    if (method === 'item/started' && params.item?.type === 'agentMessage') {
      phases.set(params.item.id, params.item.phase)
    }
    if (method === 'item/agentMessage/delta' && phases.get(params.itemId) === 'final_answer') {
      if (typeof params.delta !== 'string') throw failure('读取文本')
      text += params.delta
      if (text.length > 64000) throw failure('回复超过 64000 字符限制')
      onDelta(params.delta)
    }
    if (method === 'item/completed' && params.item?.type === 'agentMessage' &&
        (params.item.phase === 'final_answer' || params.item.phase == null)) {
      const final = params.item.text
      if (typeof final !== 'string' || final.length > 64000 || !final.startsWith(text)) throw failure('校验回复')
      if (final.length > text.length) onDelta(final.slice(text.length))
      text = final
    }
    if (method === 'turn/completed' && params.turn?.id === turnId) {
      if (params.turn.status !== 'completed') {
        const info = params.turn.error?.codexErrorInfo
        if (info === 'unauthorized') throw new BridgeError(403, 'Codex 推理未获授权。请检查账号权限并重新运行 codex login。')
        if (info === 'usageLimitExceeded' || info === 'rateLimitExceeded') {
          throw new BridgeError(429, 'Codex 额度不足或请求过于频繁。')
        }
        const category = typeof info === 'object' && info ? Object.keys(info)[0] : info
        const code = info?.[category]?.httpStatusCode
        const label = /^[a-zA-Z]{1,50}$/.test(category ?? '') ? category : 'unknown'
        throw failure('生成回复 / ' + label + (Number.isInteger(code) ? ' HTTP ' + code : ''))
      }
      if (!text.trim()) throw failure('未收到最终文本')
      return { text, usage }
    }
  }
}

export function createCodex(cwd, launch, workspace = () => cwd) {
  let desktopBound = false
  let available = [], efforts = {}, catalogRevision = 0
  launch ??= dir => {
    let fromDesktop = false
    const command = executable(() => { fromDesktop = true })
    desktopBound = fromDesktop
    return startProcess(dir, command)
  }
  function withCatalog(signal, run) {
    const revision = ++catalogRevision
    let received = false
    return session(cwd, signal, async (call, receive) => {
      const result = await catalog(call)
      signal.throwIfAborted()
      received = true
      if (revision === catalogRevision) {
        available = [...result.models]
        efforts = result.efforts
      }
      return run(result,call,receive)
    }, launch).catch(error=>{
      if (!received && revision === catalogRevision && !signal.aborted) {
        available = []
        efforts = {}
      }
      throw error
    })
  }
  return {
    desktopBound: () => desktopBound,
    get available() { return available },
    get efforts() { return efforts },
    models(signal) {
      return withCatalog(signal, ({models}) => [defaultModel, ...models])
    },
    chat(request, signal, onDelta, preferences = {}) {
      return withCatalog(signal, async ({models, preferred, efforts: current}, call, receive) => {
        const model = request.model === defaultModel ? preferred : request.model
        if (!models.has(model)) throw new BridgeError(404, '模型不在 Codex 列表中，请重新读取模型。')
        const effort = selectedEffort(Object.hasOwn(current, model) ? current[model] : undefined, preferences[model])
        const threadId = await thread(call, request, model, await workspace())
        const { turn } = await call('turn/start', {
          threadId, ...(effort ? {effort} : {}), environments: [], input: request.input
        })
        return respond(receive, threadId, turn.id, request, onDelta)
      })
    }
  }
}
