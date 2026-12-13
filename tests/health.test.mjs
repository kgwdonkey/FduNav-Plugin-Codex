import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once, EventEmitter } from 'node:events'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { PassThrough } from 'node:stream'
import { codexPackage, createHealth, desktopProbe } from '../bridge/health.mjs'
import { storeCli } from '../bridge/codex.mjs'
import { createBridge } from '../bridge/http.mjs'
import { BridgeError } from '../bridge/protocol.mjs'
import { mockCodex, pairing } from './mock.mjs'

const session = 'b66b0503-dfb4-45cc-a655-0123456789AB'
const app = 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1209.5187.0_x64__2p2nqsd0c76g0\\app\\'
const models = ['codex-default', 'mock-model']
const ready = ['fdunav-health-v1', 'session-' + session, 'desktop-running', 'cli-ready',
  'model-codex-default', 'model-mock-model']

async function serve(t, api, options) {
  const server = createBridge(api, pairing, undefined, options)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  return 'http://127.0.0.1:' + server.address().port + '/' + pairing + '/v1'
}

async function probe(url) {
  const response = await fetch(url + '/health/models')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const { object, data } = await response.json()
  assert.equal(object, 'list')
  for (const item of data) assert.deepEqual(Object.keys(item), ['id'])
  return data.map(item => item.id)
}

test('desktop package identity excludes CLI, helpers in resources and unrelated ChatGPT installs', () => {
  assert.ok(codexPackage.test(app + 'ChatGPT.exe'))
  assert.ok(codexPackage.test(app + 'Codex.exe'))
  for (const path of [
    'C:\\Users\\user\\AppData\\Local\\OpenAI\\Codex\\bin\\9cf4\\codex.exe',
    'C:\\Program Files\\ChatGPT\\ChatGPT.exe',
    app + 'resources\\codex.exe',
    app.replace('OpenAI.Codex', 'OpenAI.ChatGPT') + 'ChatGPT.exe',
    app.replace('2p2nqsd0c76g0', 'other') + 'Codex.exe'
  ]) assert.equal(codexPackage.test(path), false)
  assert.equal(desktopProbe('unsupported')(), 'unknown')
})

test('Store fallback verifies the sibling CLI once per running desktop and rechecks on restart', () => {
  let window = { pid: 123, path: app + 'ChatGPT.exe' }
  let launches = 0, queries = 0
  const locate = storeCli(() => { queries++; return window }, file => file,
    (file, args, options) => {
      launches++
      assert.equal(file, window.path.replace(/(ChatGPT|Codex)\.exe$/, 'resources\\codex.exe'))
      assert.deepEqual(args, ['--version'])
      assert.equal(options.windowsHide, true)
      assert.equal(options.env.OPENAI_API_KEY, undefined)
      return 'codex-cli 0.177.4\n'
    }, pid => pid === window?.pid)
  assert.equal(locate(), app + 'resources\\codex.exe')
  assert.equal(locate(), app + 'resources\\codex.exe')
  assert.equal(queries, 1)
  assert.equal(launches, 1)
  window = undefined
  assert.equal(locate(), undefined)
  const updated = app.replace('26.1209.5187.0', '27.1.2.0')
  window = { pid: 234, path: updated + 'Codex.exe' }
  assert.equal(locate(), updated + 'resources\\codex.exe')
  assert.equal(launches, 2)
})

test('no fallback for an untrusted process, redirected executable or denied permissions', () => {
  const discover = () => ({ pid: 123, path: app + 'ChatGPT.exe' })
  let launches = 0
  const denied = () => { launches++; throw Error('private failure details') }
  for (const path of [app.replace('OpenAI.Codex', 'OpenAI.ChatGPT') + 'ChatGPT.exe', 'C:\\Temp\\Codex.exe']) {
    assert.equal(storeCli(() => ({ pid: 123, path }), value => value, denied)(), undefined)
  }
  assert.throws(storeCli(discover, () => 'D:\\other\\codex.exe', denied), { status: 503 })
  assert.equal(launches, 0)
  assert.throws(storeCli(discover, value => value, denied), { status: 503, message: /执行权限/ })
  assert.equal(launches, 1)
  assert.throws(storeCli(discover, value => value, () => 'not the CLI', () => true), { status: 503 })
  assert.throws(storeCli(() => { throw Error('blocked') }), { status: 503, message: /无法验证/ })
})

test('only a desktop-bound CLI loses its readiness immediately with the desktop window', async () => {
  let state = 'running', calls = 0
  const health = createHealth({
    desktopBound: () => true,
    async healthModels() { calls++; return models }
  }, { session, models, desktop: () => state })
  assert.deepEqual(await health.read(), ready)
  state = 'offline'
  assert.deepEqual(await health.read(), [...ready.slice(0, 2), 'desktop-offline', 'cli-offline'])
  state = 'unknown'
  assert.deepEqual(await health.read(), [...ready.slice(0, 2), 'desktop-unknown', 'cli-unknown'])
  assert.equal(calls, 0)
  state = 'running'
  assert.deepEqual(await health.read(), ready)
  assert.equal(calls, 1)
  health.close()
})

test('Windows checks reuse the helper, stop on close and fail closed if it exits', async () => {
  let launches = 0, child
  const states = ['running', 'offline']
  const check = desktopProbe('win32', (file, args, options) => {
    launches++
    assert.equal(options.windowsHide, true)
    assert.equal(options.shell, false)
    assert.match(args.at(-1), /MainWindowHandle/)
    assert.match(args.at(-1), /SessionId/)
    child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() })
    child.stdin.on('data', data => {
      assert.equal(data.toString(), '\n')
      if (states.length) child.stdout.write(states.shift() + '\r\n')
      else child.stdout.end()
    })
    return child
  })
  assert.equal(await check(), 'running')
  assert.equal(await check(), 'offline')
  assert.equal(await check(), 'unknown')
  assert.equal(launches, 1)
  states.push('running')
  assert.equal(await check(), 'running')
  assert.equal(launches, 2)
  check.close()
  assert.equal(child.stdin.writableEnded, true)
})

test('only an exact, authenticated loopback path can read the active session', async t => {
  let calls = 0
  const url = await serve(t, {}, { session, models, desktop() { calls++; return 'running' } })
  const path = url + '/health/models'
  for (const [endpoint, options] of [
    [path.replace(pairing, 'wrong')], [path + '?x'], [path + '/'], [url + '/health'],
    [path, { method: 'POST' }], [path, { method: 'OPTIONS' }],
    [path, { headers: { Origin: 'null' } }], [path, { headers: { 'Sec-Fetch-Site': 'same-origin' } }],
    [path, { headers: { Authorization: 'Bearer fixture' } }]
  ]) {
    const response = await fetch(endpoint, options)
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('access-control-allow-origin'), null)
    assert.ok(!(await response.text()).includes(session))
  }
  const [response] = await once(get(path, { headers: { Host: 'localhost' } }), 'response')
  response.resume()
  assert.equal(response.statusCode, 404)
  assert.equal(calls, 0)
  assert.deepEqual(await probe(url), ready)
  assert.equal(calls, 1)
  const legacy = await serve(t, {})
  assert.equal((await fetch(legacy + '/health/models')).status, 404)
  assert.throws(() => createBridge({}, pairing, undefined, { session: 'not-a-uuid' }), /配对会话/)
})

test('desktop exit and restart never disable an independent CLI or pollute its catalog', async t => {
  let state = 'running', launches = 0
  const api = mockCodex(tmpdir(), 'chatgpt', () => launches++)
  const url = await serve(t, api, { session, models, desktop: () => state })
  assert.deepEqual(await probe(url), ready)
  state = 'offline'
  assert.deepEqual(await probe(url), ready.with(2, 'desktop-offline'))
  assert.equal(launches, 0)
  const response = await fetch(url + '/models')
  assert.deepEqual((await response.json()).data.map(item => item.id), models)
  const chat = await fetch(url + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: models[1], messages: [{ role: 'user', content: 'ok' }] }) })
  assert.equal((await chat.json()).choices[0].message.content, 'OK')
  state = 'unrecognized'
  assert.deepEqual(await probe(url), ready.with(2, 'desktop-unknown'))
  state = 'running'
  assert.deepEqual(await probe(url), ready)
  assert.equal(launches, 2)
})

test('catalog refresh is lazy, shared, read-only and discards revoked models or failed logins', async () => {
  let time = 0, checks = 0, calls = 0
  const api = {
    models: () => assert.fail('workspace sync must not run'),
    chat: () => assert.fail('inference must not run'),
    async healthModels(signal) {
      signal.throwIfAborted()
      calls++
      if (calls === 1) return ['codex-default', 'replacement']
      if (calls === 2) throw Error('private account details')
      return models
    }
  }
  const health = createHealth(api, { session, models, desktop() { checks++; return 'running' }, now: () => time })
  time = 59999
  assert.deepEqual(await health.read(), ready)
  assert.equal(calls, 0)
  time++
  const snapshots = await Promise.all([health.read(), health.read(), health.read()])
  for (const ids of snapshots) assert.deepEqual(ids, ready.with(-1, 'model-replacement'))
  assert.equal(calls, 1)
  assert.equal(checks, 2)
  time += 60000
  const offline = [...ready.slice(0, 3), 'cli-offline']
  assert.deepEqual(await health.read(), offline)
  time += 9999
  assert.deepEqual(await health.read(), offline)
  assert.equal(calls, 2)
  time++
  assert.deepEqual(await health.read(), ready)
  assert.equal(calls, 3)
  health.close()
})

test('a late probe cannot overwrite a newer catalog failure or a manual refresh', async t => {
  const started = Promise.withResolvers(), slow = Promise.withResolvers()
  let error = true
  const url = await serve(t, {
    healthModels() { started.resolve(); return slow.promise },
    async models() {
      if (error) throw new BridgeError(401, '登录失败')
      return models
    }
  }, { session, desktop: () => 'running' })
  const pending = probe(url)
  await started.promise
  assert.equal((await fetch(url + '/models')).status, 401)
  slow.resolve(['codex-default', 'stale'])
  assert.deepEqual(await pending, [...ready.slice(0, 3), 'cli-offline'])
  error = false
  assert.equal((await fetch(url + '/models')).status, 200)
  assert.deepEqual(await probe(url), ready)
})

test('an outstanding health check does not take up a chat slot', { timeout: 3000 }, async t => {
  const started = Promise.withResolvers(), reply = Promise.withResolvers()
  const full = Promise.withResolvers(), release = Promise.withResolvers()
  let calls = 0
  const url = await serve(t, {
    async chat() {
      if (++calls === 4) full.resolve()
      await release.promise
      return { text: 'OK' }
    }
  }, { session, models, desktop() { started.resolve(); return reply.promise } })
  const health = probe(url)
  await started.promise
  const chat = () => fetch(url + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: models[1], messages: [{ role: 'user', content: 'ok' }] }) })
  const requests = Array.from({ length: 4 }, chat)
  await full.promise
  assert.equal((await chat()).status, 429)
  reply.resolve('running')
  assert.deepEqual(await health, ready)
  release.resolve()
  for (const response of await Promise.all(requests)) assert.equal(response.status, 200)
})

test('a denied inference stays model-specific until a real success, independent of catalog reads', async t => {
  let deny = true
  const url = await serve(t, {
    models: async () => models,
    chat: async ({ model }) => {
      if (deny && model === models[1]) throw new BridgeError(403, '无权限')
      return { text: 'OK' }
    }
  }, { session, models, desktop: () => 'running' })
  const chat = model => fetch(url + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: 'ok' }] }) })
  assert.equal((await chat('!bad')).status, 400)
  assert.deepEqual(await probe(url), ready)
  assert.equal((await chat(models[1])).status, 403)
  const denied = [...ready, 'failed-mock-model']
  assert.deepEqual(await probe(url), denied)
  assert.equal((await fetch(url + '/models')).status, 200)
  assert.equal((await chat(models[0])).status, 200)
  assert.deepEqual(await probe(url), denied)
  deny = false
  assert.equal((await chat(models[1])).status, 200)
  assert.deepEqual(await probe(url), ready)
})

test('failed desktop detection, empty catalogs and cancellation never return ready by default', async () => {
  const desktop = () => { throw Error('process access denied') }
  const health = createHealth({}, { session, models: ['codex-default'], desktop })
  assert.deepEqual(await health.read(), [...ready.slice(0, 2), 'desktop-unknown', 'cli-offline'])
  const started = Promise.withResolvers()
  const waiting = createHealth({ models(signal) {
    started.resolve(signal)
    return new Promise(() => {})
  } }, { session, desktop })
  const pending = waiting.read()
  const signal = await started.promise
  waiting.close()
  assert.ok(signal.aborted)
  assert.deepEqual(await pending, [...ready.slice(0, 2), 'desktop-unknown', 'cli-unknown'])
})
