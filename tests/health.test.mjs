import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once, EventEmitter } from 'node:events'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { PassThrough } from 'node:stream'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { codexPackage, createHealth, desktopProbe } from '../bridge/health.mjs'
import { storeCli, windowsCli } from '../bridge/codex.mjs'
import { createBridge } from '../bridge/http.mjs'
import { BridgeError } from '../bridge/protocol.mjs'
import { mockCodex, credentials, bridgeFetch } from './mock.mjs'

const session = 'b66b0503-dfb4-45cc-a655-0123456789AB'

test('Windows uses the native CLI without starting the npm shell or JS shim', () => {
  const dir = 'C:\\Program Files\\npm'
  const root = dir + '\\node_modules\\@openai\\codex'
  const shim = root + '\\bin\\codex.js'
  for (const [arch,target] of [['x64','x86_64'],['arm64','aarch64']]) {
    const suffix = '\\vendor\\' + target + '-pc-windows-msvc\\bin\\codex.exe'
    const nested = root + '\\node_modules\\@openai\\codex-win32-' + arch + suffix
    const hoisted = root + '-win32-' + arch + suffix
    for (const path of [nested,hoisted,root+suffix,root+suffix.replace('\\bin\\','\\codex\\')]) {
      assert.equal(windowsCli([dir],arch,p => p === shim || p === path),path)
    }
    assert.equal(windowsCli([dir],arch,p => p === shim || p.endsWith('.cmd')),undefined)
    assert.equal(windowsCli(['relative',dir,'D:\\CLI'],arch,p => p === shim || p.endsWith('codex.exe')),'C:\\Program Files\\npm\\codex.exe')
    assert.equal(windowsCli([dir,'D:\\CLI'],arch,p => p === shim || p === 'D:\\CLI\\codex.exe'),'D:\\CLI\\codex.exe')
  }
})
const app = 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1209.5187.0_x64__2p2nqsd0c76g0\\app\\'
const models = ['codex-default', 'mock-model']
const ready = ['fdunav-health-v1', 'session-' + session, 'desktop-running', 'cli-ready',
  'model-codex-default', 'model-mock-model']
const checking = [...ready.slice(0, 3), 'cli-checking']
const unavailable = [...ready.slice(0, 3), 'cli-offline']
const unknown = [...ready.slice(0, 3), 'cli-unknown']

async function serve(t, api, options, inspect = () => {}) {
  const server = createBridge(api, {...credentials,health:options})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  inspect(server)
  return 'http://127.0.0.1:' + server.address().port + '/fdunav/' + credentials.instance + '/v1'
}

async function probe(url) {
  const response = await bridgeFetch(url + '/health/models')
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
  assert.deepEqual(await health.read(), checking)
  await nextTurn()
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
    [path.replace(credentials.instance, 'wrong')], [path + '?x'], [path + '/'], [url + '/health'],
    [path, { method: 'POST' }], [path, { method: 'OPTIONS' }],
    [path, { headers: { Origin: 'null' } }], [path, { headers: { 'Sec-Fetch-Site': 'same-origin' } }],
    [path, { headers: { Authorization: 'Bearer fixture' } }]
  ]) {
    const response = await bridgeFetch(endpoint, options)
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('access-control-allow-origin'), null)
    assert.ok(!(await response.text()).includes(session))
  }
  const [response] = await once(get(path, { headers: { Host:'localhost', Authorization:'Bearer '+credentials.apiKey } }), 'response')
  response.resume()
  assert.equal(response.statusCode, 404)
  assert.equal(calls, 0)
  assert.deepEqual(await probe(url), ready)
  assert.equal(calls, 1)
  const legacy = await serve(t, {})
  assert.equal((await bridgeFetch(legacy + '/health/models')).status, 404)
  assert.throws(() => createBridge({}, {...credentials,health:{ session: 'not-a-uuid' }}), /配对会话/)
})

test('desktop exit and restart never disable an independent CLI or pollute its catalog', async t => {
  let state = 'running', launches = 0
  const api = mockCodex(tmpdir(), 'chatgpt', () => launches++)
  const url = await serve(t, api, { session, models, desktop: () => state })
  assert.deepEqual(await probe(url), ready)
  state = 'offline'
  assert.deepEqual(await probe(url), ready.with(2, 'desktop-offline'))
  assert.equal(launches, 0)
  const response = await bridgeFetch(url + '/models')
  assert.deepEqual((await response.json()).data.map(item => item.id), models)
  const chat = await bridgeFetch(url + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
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
  for (const ids of snapshots) assert.deepEqual(ids, ready)
  assert.equal(checks, 2)
  await nextTurn()
  assert.equal(calls, 1)
  assert.deepEqual(await health.read(), ready.with(-1, 'model-replacement'))
  time += 60000
  assert.deepEqual(await health.read(), ready.with(-1, 'model-replacement'))
  await nextTurn()
  assert.deepEqual(await health.read(), unavailable)
  time += 9999
  assert.deepEqual(await health.read(), unavailable)
  assert.equal(calls, 2)
  time++
  assert.deepEqual(await health.read(), checking)
  await nextTurn()
  assert.deepEqual(await health.read(), ready)
  assert.equal(calls, 3)
  health.close()
})

test('a 12.29s refresh leaves each desktop probe responsive and a reconnect joins it', { timeout: 3000 }, async t => {
  let time = 0, state = 'running', server, calls = 0
  const slow = Promise.withResolvers(), started = Promise.withResolvers()
  const url = await serve(t, {
    healthModels(signal) { calls++; started.resolve(signal); return slow.promise },
    models() { assert.fail('implicit refresh must not sync a workspace') }
  }, { session, models, now: () => time, desktop: () => state }, value => { server = value })
  time = 60000
  assert.deepEqual(await probe(url), ready)
  const underlying = await started.promise
  const visitor = new AbortController()
  const waiting = server.refreshModels(visitor.signal)
  const reconnect = server.refreshModels()
  visitor.abort()
  await assert.rejects(waiting, { name: 'AbortError' })
  for (time = 63000; time <= 72000; time += 3000) {
    state = time === 66000 ? 'offline' : 'running'
    assert.deepEqual(await probe(url), ready.with(2, 'desktop-' + state))
  }
  assert.equal(calls, 1)
  assert.ok(!underlying.aborted)
  time = 72290
  const replacement = ['codex-default', 'new-model']
  slow.resolve(replacement)
  assert.deepEqual(await reconnect, replacement)
  assert.deepEqual(await probe(url), ready.with(-1, 'model-new-model'))
})

test('grace ends 85s after the last verified catalog, even if a query started late', async () => {
  let time = 0
  const slow = Promise.withResolvers()
  const health = createHealth({ healthModels: () => slow.promise }, {
    session, models, now: () => time, desktop: () => 'running'
  })
  time = 80000
  assert.deepEqual(await health.read(), ready)
  await nextTurn()
  time = 84999
  assert.deepEqual(await health.read(), ready)
  time = 85000
  assert.deepEqual(await health.read(), checking)
  slow.resolve(['codex-default', 'restored'])
  await nextTurn()
  assert.deepEqual(await health.read(), ready.with(-1, 'model-restored'))
  health.close()
})

test('sleep and backwards clock jumps discard pre-suspend results and recover only on fresh evidence', async () => {
  let time = 0
  const jobs = []
  const manual = Promise.withResolvers()
  const health = createHealth({
    models: () => manual.promise,
    healthModels(signal) {
      const next = Promise.withResolvers()
      jobs.push({ ...next, signal })
      return next.promise
    }
  }, { session, models, now: () => time, desktop: () => 'running' })
  time = 60000
  assert.deepEqual(await health.read(), ready)
  await nextTurn()
  time += 8 * 3600000
  assert.deepEqual(await health.read(), checking)
  assert.ok(jobs[0].signal.aborted)
  await nextTurn()
  jobs[0].resolve(['codex-default', 'stale'])
  await nextTurn()
  assert.deepEqual(await health.read(), checking)
  jobs[1].resolve(models)
  await nextTurn()
  assert.deepEqual(await health.read(), ready)
  time += 5000
  assert.deepEqual(await health.read(), ready)
  time -= 1000
  assert.deepEqual(await health.read(), checking)
  await nextTurn()
  time += 8 * 3600000
  jobs[2].resolve(['codex-default', 'arrived-after-sleep'])
  await nextTurn()
  assert.deepEqual(await health.read(), checking)
  await nextTurn()
  jobs[3].resolve(['codex-default', 'recovered'])
  await nextTurn()
  assert.deepEqual(await health.read(), ready.with(-1, 'model-recovered'))
  assert.equal(jobs.length, 4)
  const oldRequest = health.requestModels(new AbortController().signal)
  time += 8 * 3600000
  assert.deepEqual(await health.read(), checking)
  await nextTurn()
  jobs[4].resolve(models)
  await nextTurn()
  manual.resolve(['codex-default', 'old-manual'])
  await assert.rejects(oldRequest, { name: 'TimeoutError' })
  assert.deepEqual(await health.read(), ready)
  health.close()
})

test('a cold, hung CLI times out, drops late data and waits for a new query before retrying', async () => {
  let time = 0, calls = 0, first
  const slow = Promise.withResolvers()
  const health = createHealth({
    async healthModels(signal) {
      if (++calls > 1) return models
      first = signal
      return slow.promise
    }
  }, { session, models: [], now: () => time, desktop: () => 'running' })
  assert.deepEqual(await health.read(), checking)
  await nextTurn()
  time = 24999
  assert.deepEqual(await health.read(), checking)
  time++
  assert.deepEqual(await health.read(), unknown)
  assert.equal(first.reason.name, 'TimeoutError')
  slow.resolve(['codex-default', 'late'])
  await nextTurn()
  time = 34999
  assert.deepEqual(await health.read(), unknown)
  time += 3600000
  await nextTurn()
  assert.equal(calls, 1)
  assert.deepEqual(await health.read(), checking)
  await nextTurn()
  assert.deepEqual(await health.read(), ready)
  assert.equal(calls, 2)
  health.close()
})

test('desktop-bound exit aborts an in-flight refresh and a late reply cannot revive the session', async () => {
  let time = 0, state = 'running', signal
  const slow = Promise.withResolvers()
  const health = createHealth({
    desktopBound: () => true,
    healthModels(input) { signal = input; return slow.promise }
  }, { session, models, now: () => time, desktop: () => state })
  time = 60000
  assert.deepEqual(await health.read(), ready)
  await nextTurn()
  state = 'offline'
  assert.deepEqual(await health.read(), unavailable.with(2, 'desktop-offline'))
  assert.ok(signal.aborted)
  slow.resolve(models)
  await nextTurn()
  assert.deepEqual(await health.read(), unavailable.with(2, 'desktop-offline'))
  state = 'running'
  assert.deepEqual(await health.read(), checking)
  health.close()
})

test('explicit refresh propagates the real CLI failure and invalidates cached models immediately', async () => {
  const denied = new BridgeError(401, 'login required')
  const health = createHealth({ healthModels() { throw denied } }, {
    session, models, desktop: () => 'running'
  })
  assert.deepEqual(await health.read(), ready)
  await assert.rejects(health.refreshModels(), error => error === denied)
  assert.deepEqual(await health.read(), unavailable)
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
  assert.deepEqual(await probe(url), checking)
  await started.promise
  assert.equal((await bridgeFetch(url + '/models')).status, 401)
  slow.resolve(['codex-default', 'stale'])
  assert.deepEqual(await probe(url), unavailable)
  error = false
  assert.equal((await bridgeFetch(url + '/models')).status, 200)
  assert.deepEqual(await probe(url), ready)
})

test('a pending /models request supplies health checks and an older reply cannot overwrite the newer one', async t => {
  const started = Promise.withResolvers(), first = Promise.withResolvers()
  let reads = 0, extra = 0, server
  const url = await serve(t, {
    models() {
      if (++reads > 1) return models
      started.resolve()
      return first.promise
    },
    healthModels() { extra++; return models }
  }, { session, desktop: () => 'running' }, value => { server = value })
  const request = bridgeFetch(url + '/models')
  await started.promise
  assert.deepEqual(await probe(url), checking)
  const joined = server.refreshModels()
  first.resolve(models)
  assert.deepEqual(await joined, models)
  assert.equal((await request).status, 200)
  assert.deepEqual(await probe(url), ready)
  assert.equal(extra, 0)

  const stale = Promise.withResolvers()
  let previous = true
  const health = createHealth({ models: () => previous ? stale.promise : models }, {
    session, desktop: () => 'running'
  })
  const old = health.requestModels(new AbortController().signal)
  previous = false
  await health.requestModels(new AbortController().signal)
  stale.resolve(['codex-default', 'obsolete'])
  await old
  assert.deepEqual(await health.read(), ready)
  health.close()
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
  const chat = () => bridgeFetch(url + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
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
  const chat = model => bridgeFetch(url + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: 'ok' }] }) })
  assert.equal((await chat('!bad')).status, 400)
  assert.deepEqual(await probe(url), ready)
  assert.equal((await chat(models[1])).status, 403)
  const denied = [...ready, 'failed-mock-model']
  assert.deepEqual(await probe(url), denied)
  assert.equal((await bridgeFetch(url + '/models')).status, 200)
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
  assert.deepEqual(await waiting.read(), checking.with(2, 'desktop-unknown'))
  const signal = await started.promise
  waiting.close()
  assert.ok(signal.aborted)
  await assert.rejects(waiting.refreshModels(), { name: 'AbortError' })
})
