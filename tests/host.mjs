// Run against an unmodified source checkout with Node 24. No Electron UI or real database required.
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { connect, id, draft, apply } from '../fdunav.mjs'
import { createBridge } from '../bridge/http.mjs'
import { mockCodex, pairing } from './mock.mjs'

if (!process.env.FDUNAV_ROOT) throw Error('请将 FDUNAV_ROOT 设为 FduNav-Desktop 的源码目录。')
const root = pathToFileURL(resolve(process.env.FDUNAV_ROOT, 'src') + '/').href
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'electron') return { shortCircuit: true, url: 'data:text/javascript,export const safeStorage={},net={}' }
    if (specifier === './research-tools') return { shortCircuit: true, url: 'data:text/javascript,export const researchTools=[]' }
    if (specifier === './mail-service') return { shortCircuit: true, url: 'data:text/javascript,export class MailError extends Error{}' }
    if (context.parentURL?.startsWith(root) && specifier.startsWith('.')) {
      const url = new URL(specifier + '.ts', context.parentURL)
      if (existsSync(url)) return { shortCircuit: true, url: url.href }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url.startsWith(root) && url.endsWith('.ts')) {
      return { shortCircuit: true, format: 'module',
        source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' }) }
    }
    return next(url, context)
  }
})
const { PluginStore } = await import(root + 'main/plugin-store.ts')
const { PluginRuntime } = await import(root + 'renderer/src/plugins/runtime.ts')
const { PluginConnection } = await import(root + 'plugin-sdk/connection.ts')
const { registerLlmHandlers } = await import(root + 'main/llm.ts')
const { completeLlm } = await import(root + 'main/llm-connection.ts')
const { streamLlmWithTools } = await import(root + 'main/llm-stream.ts')
const { parseSummaryOutput } = await import(root + 'main/notice-summary.ts')
const { parseExtraction } = await import(root + 'shared/daily-report.ts')
const { emptyLlmSettings } = await import(root + 'shared/llm.ts')
const { configuredChatTools } = await import(root + 'main/chat-tools.ts')

async function install(t) {
  const dir = await mkdtemp(join(tmpdir(), 'fdunav-install-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = new PluginStore(dir)
  await store.load()
  const archive = fileURLToPath(new URL('../package.zip', import.meta.url))
  assert.equal(await store.installArchive(archive), id)
  assert.equal(store.snapshot(false).installed[0].enabled, false)
  await store.setEnabled(id, true)
  await store.reload()
  const state = store.snapshot(false)
  assert.deepEqual(state.issues, [])
  const plugin = state.installed[0]
  assert.equal(plugin.enabled, true)
  assert.deepEqual(plugin.manifest.permissions, ['llm'])
  assert.ok((await store.readme(id)).markdown.includes('Codex'))
  for (const asset of ['index.html', 'page.mjs', 'fdunav.mjs', 'style.css', 'start.mjs', 'bridge/codex.mjs']) {
    assert.ok(await store.asset(id, asset))
  }
  return state
}

test('upstream archive installer, consent, reload, assets and plugin route', async t => {
  const state = await install(t)
  const runtime = new PluginRuntime(state, {})
  assert.equal(runtime.pages.get('plugin.' + id + '/connect').entry, 'index.html')
})

test('real plugin RPC, settings, model list, connection test, summary, daily, SSE and tool round-trip', async t => {
  const state = await install(t)
  const dir = await mkdtemp(join(tmpdir(), 'fdunav-host-test-'))
  const server = createBridge(mockCodex(dir), pairing, console.error)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections()
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
  const url = 'http://127.0.0.1:' + server.address().port + '/' + pairing + '/v1'
  const handlers = new Map()
  let database = { ...emptyLlmSettings(), model: 'old', baseUrl: 'https://example.invalid/v1',
    encryptedApiKey: new Uint8Array([1]), chatPrompt: '原聊天提示词', responseLimitMiB: 12 }
  let enabled = false
  const service = registerLlmHandlers({
    getLlmSettings: () => database, saveLlmSettings: value => { database = value },
    getLlmEnabled: () => enabled, setLlmEnabled: value => { enabled = value }
  }, (name, handler) => handlers.set(name, handler))
  const llm = Object.fromEntries(['get', 'setEnabled', 'test', 'models', 'save'].map(name =>
    [name, (...args) => handlers.get('llm:' + (name === 'setEnabled' ? 'set-enabled' : name))({}, ...args)]))
  const runtime = new PluginRuntime(state, { llm })
  const page = runtime.pages.get('plugin.' + id + '/connect')
  const { port1, port2 } = new MessageChannel()
  let ready = false
  const connection = new PluginConnection(port1, (method, [op, args]) => {
    assert.equal(method, 'call')
    return runtime.call(page.manifest, op, args)
  }, signal => { ready = signal === 'ready' })
  t.after(() => connection.close())
  const parent = {}
  const client = await connect({ parent, location: { protocol: 'fdunav-plugin:', hostname: id },
    addEventListener(key, handler) {
      handler({ source: parent, ports: [port2], data: { type: 'fdunav:connect', pluginId: id,
        apiVersion: 1, surface: page.surface } })
    }, removeEventListener() {} })
  assert.equal((await client.llm('get')).enabled, false)
  assert.ok(ready)
  const current = await client.llm('setEnabled', true)
  assert.ok(current.hasApiKey)
  const input = draft(current, url, 'codex-default')
  assert.deepEqual(await client.llm('models', input), ['codex-default', 'mock-model'])
  assert.ok((await client.llm('test', input)).elapsedMs >= 0)
  await assert.rejects(apply(client, current, url, input.model, false), /清除/)
  assert.ok(database.encryptedApiKey)
  database.dailyInstructions = '新的日报要求'
  const saved = await apply(client, current, url, input.model, true)
  assert.equal(saved.hasApiKey, false)
  assert.equal(saved.dailyInstructions, '新的日报要求')
  assert.equal(saved.chatPrompt, '原聊天提示词')
  assert.equal(saved.responseLimitMiB, 12)
  const conn = await service.getConnection()
  assert.equal(conn.apiKey, '')
  const signal = AbortSignal.timeout(12000)
  const user = content => ({ role: 'user', content })
  const summary = await completeLlm(conn, [{ role: 'system', content: saved.summaryPrompt }, user('summary')], signal)
  assert.deepEqual(parseSummaryOutput(summary), { content: '讲座通知', relevance: 'related' })
  const extraction = await completeLlm(conn, [user('daily')], signal)
  assert.equal(parseExtraction(JSON.parse(extraction), { label: '模拟通知' }, '参加讲座')[0].title, '讲座')
  const tools = configuredChatTools(saved.toolDescriptions)
  const messages = [{ role: 'system', content: saved.chatPrompt }, user('call')]
  const first = await streamLlmWithTools(conn, messages, tools, signal, { delays: [] })
  assert.equal(first.content, null)
  assert.equal(first.tool_calls[0].function.name, 'list_events')
  messages.push(first, { role: 'tool', tool_call_id: first.tool_calls[0].id, content: '[]' })
  let text = '', usage
  const result = await streamLlmWithTools(conn, messages, tools, signal, {
    onDelta: x => { text += x }, onUsage: x => { usage = x }, delays: []
  })
  assert.equal(text, '没有日程。')
  assert.equal(result.content, text)
  assert.equal(usage.completionTokens, 4)
  assert.equal(usage.cacheHitTokens, 3)
})
