import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { installPage, publishPair } from '../bridge/desktop.mjs'
import { id, manifest, provider, bridgeKey, folderKey } from '../profile.mjs'
import { launchConnector, probeHelper, stopConnector } from '../connector.mjs'

const helper = fileURLToPath(new URL('../helper.mjs', import.meta.url))
const { launchRequest, launchReply } = provider.storage
const start = () => ({ action: 'start', nonce: randomUUID(), time: Date.now() })
const ping = () => ({ action: 'ping', nonce: randomUUID(), time: Date.now() })
const probeKey = 'launcher-probe-v1', aliveKey = 'launcher-alive-v1'
const normal = { safeMode: false, installed: [{ manifest, enabled: true }] }
const previousReleases = ['1.3.1', '1.4.0', '1.4.1', '1.5.0', '1.6.0']

async function until(check, timeout = 6000) {
  const end = Date.now() + timeout
  do {
    const value = check()
    if (value) return value
    await sleep(30)
  } while (Date.now() < end)
  assert.fail('Timed out waiting for ' + check)
}

async function free(port = 0) {
  const probe = createServer()
  probe.listen(port, '127.0.0.1')
  await once(probe, 'listening')
  const selected = probe.address().port
  probe.close()
  await once(probe, 'close')
  return selected
}

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'fdunav 助手测试 '))
  const file = join(root, 'plugins', 'storage', id + '.json')
  const host = join(root, 'host.cjs')
  const codex = join(root, 'codex.js')
  const log = join(root, 'calls.txt')
  const port = await free()
  const env = { ...process.env, USERPROFILE: root, HOME: root, TMPDIR: root, TEMP: root, TMP: root, APPDATA: root,
    FDUNAV_CODEX_PORT: String(port), FDUNAV_CLI_BIN: host + '.mjs', FDUNAV_CODEX_BIN: codex,
    FDUNAV_USER_DATA_DIR: root, FIXTURE_FILE: file, FIXTURE_LOG: log }
  const config = (state = normal, mode = '') => writeFileSync(join(root, 'config.json'), JSON.stringify({ state, mode }))
  config()
  const storage = () => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  const write = (key, value) => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file + '.tmp', JSON.stringify({ ...storage(), [key]: value }))
    renameSync(file + '.tmp', file)
  }
  const calls = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
  writeFileSync(host + '.mjs', "import './host.cjs'")
  const setup = [
    "const assert = require('node:assert/strict')",
    "const { appendFileSync, readFileSync, writeFileSync, renameSync } = require('node:fs')",
    "const { state, mode } = require(process.env.FDUNAV_USER_DATA_DIR + '/config.json')",
    "const record = line => appendFileSync(process.env.FIXTURE_LOG, line + '\\n')",
    "process.on('uncaughtExceptionMonitor', error => record(error.stack))"
  ]
  writeFileSync(host, [...setup,
    "const [domain, action, flag] = process.argv.slice(2)",
    "const file = process.env.FIXTURE_FILE",
    "assert.equal(domain, 'plugins')",
    "let data = null",
    "if (action === 'get') {",
    "  data = state; record('get')",
    "  if (mode === 'cold-host') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,3700)",
    "}",
    "else {",
    "  assert.equal(flag, '--stdin')",
    "  const {id, key, value} = JSON.parse(readFileSync(0,'utf8'))",
    "  assert.equal(id,'local.fdunav.codex')",
    "  const store = JSON.parse(readFileSync(file,'utf8'))",
    "  if (action === 'storage-get') {",
    "    assert.ok(['launcher-probe-v1','launcher-request-v1','desktop-v1','folder-request-v1'].includes(key))",
    "    data = mode === 'mismatch' ? { ...store[key], path: 'ignored' } : store[key]",
    "    record(key === 'launcher-request-v1' ? 'read' : 'read ' + key)",
    "    if (mode === 'replace' && key === 'desktop-v1' && data?.managedByHelper) {",
    "      const replacement = { ...data, session: require('node:crypto').randomUUID() }",
    "      delete replacement.managedByHelper",
    "      writeFileSync(file, JSON.stringify({ ...store, [key]: replacement }))",
    "    }",
    "    if (mode === 'late-folder' && key === 'folder-request-v1') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,2600)",
    "  } else {",
    "    assert.equal(action, 'storage-set')",
    "    assert.ok(['desktop-v1','launcher-alive-v1','launcher-reply-v1','folder-request-v1'].includes(key))",
    "    writeFileSync(file + '.host', JSON.stringify({ ...store, [key]: value }))",
    "    renameSync(file + '.host',file)",
    "    record(value === null ? 'clear ' + key : value.status || key)",
    "  }",
    "}",
    "console.log(JSON.stringify({ok:true,data}))"
  ].join('\n'))
  writeFileSync(codex, [...setup,
    "assert.equal(process.argv[2],'app-server')",
    "require('node:readline').createInterface({ input: process.stdin }).on('line', line => {",
    "  const { id, method } = JSON.parse(line)",
    "  record(method)",
    "  const answer = result => console.log(JSON.stringify({ id,result }))",
    "  if (method === 'initialize') answer({})",
    "  else if (method === 'initialized') return",
    "  else if (method === 'account/read') answer({ account: mode === 'login' ? null : { type:'chatgpt' } })",
    "  else if (method === 'model/list') {",
    "    if (mode === 'crash') process.exit(2)",
    "    if (mode === 'hang') return",
    "    const model = mode === 'new-catalog' ? 'new-model' : 'gpt-6.1-terra'",
    "    setTimeout(() => answer({data:[{model}]}), mode === 'cold-catalog' ? 12300 : mode === 'slow' ? 1600 : 20)",
    "  } else assert.fail('no inference expected')",
    "})"
  ].join('\n'))
  const children = []
  function run(entry = helper) {
    const child = spawn(process.execPath, [entry, '--stop-on-eof'], { env, cwd: root, windowsHide: true })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })
    const exited = once(child, 'close')
    const stop = async () => {
      child.stdin.end()
      const [code] = await exited
      assert.equal(code, 0, output)
    }
    children.push({ child, exited })
    return { child, stop, output: () => output, ready: () => until(() => output.includes('已待命')) }
  }
  t.after(async () => {
    for (const { child, exited } of children) {
      if (child.exitCode === null) child.kill()
      await exited
    }
    rmSync(root, { force: true, recursive: true, maxRetries: 5 })
  })
  return { root, file, port, env, host, run, calls, config, storage, write, client: { write, read: key => storage()[key] } }
}

test('a reused process ID or truncated old lock cannot block a new helper', async t => {
  const f = await fixture(t)
  const key = createHash('sha256').update(process.platform === 'win32' ? f.file.toLowerCase() : f.file).digest('hex')
  const lock = join(f.root, 'fdunav-codex-helper-' + key + '.pid')
  const stale = new Date(process.platform === 'win32' ? Date.now() - process.uptime() * 1000 - 60000 : 0)
  for (const data of [JSON.stringify({ pid: process.pid, token: randomUUID() }), '{']) {
    writeFileSync(lock, data)
    utimesSync(lock, stale, stale)
    const helper = f.run()
    await helper.ready()
    assert.equal(JSON.parse(readFileSync(lock, 'utf8')).pid, helper.child.pid)
    await helper.stop()
  }
  assert.deepEqual(f.calls(), [])
})

test('documented standalone helper matches both checksums and pairs only after a start request', async t => {
  const f = await fixture(t)
  const entry = manifest.nativeHelper.entry
  const file = join(f.root,entry)
  copyFileSync(new URL('../'+entry,import.meta.url),file)
  const hash = createHash('sha256').update(readFileSync(file)).digest('hex')
  const readme = readFileSync(new URL('../README.md',import.meta.url),'utf8')
  assert.ok(readme.startsWith('# 重要提醒'))
  assert.ok(readme.includes('node ".\\'+entry+'"'))
  assert.ok(readme.includes('/releases/download/v'+manifest.version+'/'+entry))
  assert.deepEqual(readme.match(/[a-f0-9]{64}/g),[hash,hash])
  const running = f.run(file)
  await running.ready()
  assert.equal(await probeHelper(f.client),true)
  assert.equal(f.storage()[bridgeKey],undefined)
  await free(f.port)
  const pair = await launchConnector(f.client,'helper.cmd')
  assert.equal(pair.managedByHelper,true)
  assert.equal(await stopConnector(f.client,pair),true)
  await running.stop()
})

test('a recent wake probe survives a cold host and never launches Codex or an HTTP listener', async t => {
  const f = await fixture(t)
  f.config(normal, 'cold-host')
  const probe = ping()
  f.write(probeKey, probe)
  f.write(launchRequest, start())
  const helper = f.run()
  await helper.ready()
  await until(() => f.storage()[aliveKey], 15000).catch(error => {
    assert.fail(error.message + ' (' + f.calls().join(', ') + ') ' + helper.output())
  })
  assert.deepEqual(f.storage()[aliveKey], { nonce: probe.nonce, status: 'ready', version: manifest.version })
  assert.deepEqual(f.calls(), ['get', 'read launcher-probe-v1', 'ready'])
  assert.equal(f.storage()[launchReply], undefined)
  assert.equal(f.storage()[bridgeKey], undefined)
  assert.equal(existsSync(join(f.root, '.fdunav-codex')), false)
  await free(f.port)
  await helper.stop()
  const before = f.calls()
  const restarted = f.run()
  await restarted.ready()
  await sleep(600)
  assert.deepEqual(f.calls(), before)
  f.config({ safeMode:false, installed:[{ enabled:true, manifest:{ ...manifest, permissions:['widgets','llm'] } }] })
  const next = ping()
  f.write(probeKey, next)
  await until(() => f.storage()[aliveKey].nonce === next.nonce)
  assert.deepEqual(f.calls().slice(before.length), ['get','read launcher-probe-v1','ready'])
  await restarted.stop()
})

test('wake probes reject extra fields, expired requests, an old page and wrong widget permissions', async t => {
  const f = await fixture(t)
  const helper = f.run()
  await helper.ready()
  for (const request of [{ ...ping(), path:'ignored' }, { ...ping(), time:Date.now() - 16000 }, start()]) {
    f.write(probeKey, request)
    await sleep(600)
  }
  assert.deepEqual(f.calls(), [])
  const mismatches = [...previousReleases.map(version => ({version})), {nativeHelper:{entry:'other.cjs'}},
    { permissions:['llm'] }, { permissions:['llm','widgets','tasks'] },
    { widgets:[] }, { widgets:[{ ...manifest.widgets[0], transparent:true }] }]
  for (const changes of mismatches) {
    const before = f.calls().length
    f.config({ safeMode: false, installed:[{ enabled:true, manifest:{ ...manifest, ...changes } }] })
    f.write(probeKey, ping())
    await until(() => f.calls().length > before)
  }
  assert.deepEqual(f.calls(), Array(mismatches.length).fill('get'))
  assert.equal(f.storage()[aliveKey], undefined)
  await helper.stop()
})

test('idle helper ignores old, malformed, expired, foreign and replayed signals and opens no HTTP port', async t => {
  const f = await fixture(t)
  const previous = start()
  f.write(launchRequest, previous)
  const helper = f.run()
  await helper.ready()
  const second = f.run()
  await second.stop()
  assert.match(second.output(), /已在运行/)
  for (const request of [
    { ...previous, time: Date.now() }, { ...start(), path: 'bad' }, { ...start(), action: 'exec' },
    { ...start(), nonce: [randomUUID()] }, { ...start(), time: Date.now() - 10001 },
    { ...start(), time: Date.now() + 60000 }
  ]) {
    f.write(launchRequest, request)
    await sleep(600)
  }
  writeFileSync(join(dirname(f.file), 'other.json'), JSON.stringify({ [launchRequest]: start() }))
  await sleep(600)
  assert.deepEqual(f.calls(), [])
  assert.equal(existsSync(join(f.root, '.fdunav-codex')), false)
  await free(f.port)
  await helper.stop()
})

test('button uses only the host CLI for writes, pairs before ready, rechecks the same session and stops with the helper', async t => {
  const f = await fixture(t)
  const helper = f.run()
  await helper.ready()
  const pair = await launchConnector(f.client, 'helper.cmd')
  await until(() => helper.output().includes('连接程序已启动并配对'))
  assert.equal(f.storage()[bridgeKey].session, pair.session)
  assert.equal(f.storage()[launchReply].session, pair.session)
  assert.deepEqual(f.calls(), ['get','read','starting','initialize','initialized','account/read','model/list',
    'get','read','desktop-v1','ready'])
  assert.equal(helper.output().includes(pair.address), false)
  assert.match(helper.output(), /连接程序已启动并配对/)
  assert.doesNotMatch(helper.output(), /已连接/)
  const earlier = f.storage()[launchRequest]
  const again = await launchConnector(f.client, 'helper.cmd')
  assert.deepEqual(pair, again)
  assert.equal(f.calls().filter(call => call === 'model/list').length, 2)
  const before = f.calls()
  f.write(launchRequest, { ...earlier, time: Date.now() })
  await sleep(800)
  assert.deepEqual(f.calls(), before)
  await helper.stop()
  await free(f.port)
  const restarted = f.run()
  await restarted.ready()
  await sleep(600)
  assert.deepEqual(f.calls(), before)
  const next = await launchConnector(f.client, 'helper.cmd')
  assert.equal(next.address, pair.address)
  assert.notEqual(next.session, pair.session)
  await restarted.stop()
})

test('slow model discovery, expired login, catalog changes and a discarded temporary directory recover on demand', async t => {
  const f = await fixture(t)
  const helper = f.run()
  await helper.ready()
  f.config(normal, 'cold-catalog')
  let starting = 0
  const pair = await launchConnector(f.client, 'helper.cmd', () => { starting++ })
  assert.equal(starting, 1)
  f.config(normal, 'login')
  await assert.rejects(launchConnector(f.client, 'helper.cmd'), /登录/)
  assert.equal(f.storage()[launchReply].error, 'login')
  f.config(normal, 'new-catalog')
  const renewed = await launchConnector(f.client, 'helper.cmd')
  assert.equal(renewed.session, pair.session)
  assert.deepEqual(renewed.models, ['new-model'])
  const work = readdirSync(f.root, { withFileTypes:true }).filter(d => d.isDirectory() && /^fdunav-codex-\w{6}$/.test(d.name))
  assert.equal(work.length, 1)
  rmdirSync(join(f.root, work[0].name))
  const replacement = await launchConnector(f.client, 'helper.cmd')
  assert.notEqual(replacement.session, pair.session)
  assert.equal(replacement.address, pair.address)
  await helper.stop()
})

test('stopping a running bridge does not wait for a hung reconnect', async t => {
  const f = await fixture(t)
  const helper = f.run()
  await helper.ready()
  const pair = await launchConnector(f.client, 'helper.cmd')
  f.config(normal, 'hang')
  f.write(launchRequest, start())
  await until(() => f.calls().filter(c => c === 'model/list').length === 2)
  assert.equal(await stopConnector(f.client, pair), true)
  assert.equal(f.storage()[bridgeKey], null)
  await free(f.port)
  await helper.stop()
})

test('safe mode, disabled or replaced plugin and mismatched host storage cannot start a bridge', async t => {
  const f = await fixture(t)
  const helper = f.run()
  await helper.ready()
  for (const state of [
    { ...normal, safeMode: true },
    { ...normal, installed: [{ manifest, enabled: false }] },
    { ...normal, installed: [{ manifest: { ...manifest, version: '1.2.0' }, enabled: true }] },
    { ...normal, installed: [{ manifest: { ...manifest, id: 'other' }, enabled: true }] }
  ]) {
    const count = f.calls().length
    f.config(state)
    f.write(launchRequest, start())
    await until(() => f.calls().length > count)
    assert.equal(f.calls().at(-1), 'get')
  }
  f.config(normal, 'mismatch')
  f.write(launchRequest, start())
  await until(() => f.calls().includes('read'))
  await sleep(300)
  assert.deepEqual(f.calls(), ['get','get','get','get','get','read'])
  assert.equal(f.storage()[launchReply], undefined)
  await free(f.port)
  await helper.stop()
})

for (const release of previousReleases) test('a v' + release + ' page retains its original start and stop permissions', async t => {
  const f = await fixture(t)
  const old = release === '1.3.1' ? { ...manifest, version:release, permissions:['llm'], widgets:[] } :
    { ...manifest, version:release }
  f.config({ safeMode:false, installed:[{enabled:true,manifest:old}] })
  const helper = f.run()
  await helper.ready()
  const pair = await launchConnector(f.client,'helper.cmd')
  assert.equal(pair.managedByHelper,true)
  assert.equal(await stopConnector(f.client,pair),true)
  await free(f.port)
  await helper.stop()
})

test('the page stops only its current managed session, retires earlier starts and can start again', async t => {
  const f = await fixture(t)
  const helper = f.run()
  await helper.ready()
  const pair = await launchConnector(f.client, 'helper.cmd')
  assert.equal(pair.managedByHelper, true)
  const original = f.storage()[bridgeKey]
  await assert.rejects(stopConnector(f.client, { ...pair, session: randomUUID() }), /其他方式/)
  assert.equal(f.storage()[launchReply].error, 'unmanaged')
  f.write(bridgeKey, { ...original, managedByHelper: false })
  await assert.rejects(stopConnector(f.client, pair), /其他方式/)
  assert.equal(f.storage()[bridgeKey].managedByHelper, false)
  f.write(bridgeKey, original)
  const invalid = { ...start(), action: 'stop', session: pair.session, command: 'ignored' }
  f.write(launchRequest, invalid)
  await sleep(650)
  assert.notEqual(f.storage()[launchReply].nonce, invalid.nonce)
  const earlier = start()
  assert.equal(await stopConnector(f.client, pair), true)
  assert.deepEqual(f.storage()[launchReply], { nonce: f.storage()[launchRequest].nonce, status: 'stopped', session: pair.session })
  assert.equal(f.storage()[bridgeKey], null)
  assert.equal(helper.child.exitCode, null)
  const before = f.calls()
  f.write(launchRequest, earlier)
  await sleep(700)
  assert.deepEqual(f.calls(), before)
  await free(f.port)
  const another = await launchConnector(f.client, 'helper.cmd')
  assert.notEqual(another.session, pair.session)
  assert.equal(another.address, pair.address)
  f.config(normal, 'replace')
  assert.equal(await stopConnector(f.client, another), true)
  assert.notEqual(f.storage()[bridgeKey].session, another.session)
  assert.equal(f.storage()[bridgeKey].managedByHelper, undefined)
  await free(f.port)
  await helper.stop()
})

test('independent pairings never grant helper stop authority, even with a forged management flag', async t => {
  const f = await fixture(t)
  const helper = f.run()
  await helper.ready()
  const listener = createServer()
  listener.listen(f.port, '127.0.0.1')
  await once(listener, 'listening')
  try {
    const url = 'http://127.0.0.1:' + f.port + '/' + 'a'.repeat(32) + '/v1'
    const pair = await publishPair(f.client, url, ['codex-default','gpt-6.1-terra'], {}, randomUUID())
    assert.equal(Object.hasOwn(pair, 'managedByHelper'), false)
    assert.deepEqual(f.storage()[bridgeKey], pair)
    f.write(bridgeKey, { ...pair, managedByHelper: true })
    await assert.rejects(stopConnector(f.client, provider.parsePair(f.storage()[bridgeKey])), /其他方式/)
    assert.equal(f.storage()[launchReply].error, 'unmanaged')
    assert.equal(f.storage()[bridgeKey].session, pair.session)
    assert.equal(listener.listening, true)
    assert.equal(f.calls().includes('initialize'), false)
  } finally { listener.close() }
  await helper.stop()
})

test('workspace refresh preserves management and an outstanding folder request cannot republish after stop', async t => {
  const f = await fixture(t)
  const config = join(f.root, '.fdunav-codex')
  mkdirSync(config)
  writeFileSync(join(config, 'workspace.json'), JSON.stringify({ directory: f.root }))
  const helper = f.run()
  await helper.ready()
  const pair = await launchConnector(f.client, 'helper.cmd')
  assert.ok(pair.workspace.name)
  const reset = async () => {
    f.write(folderKey, { action: 'reset', session: pair.session, time: Date.now(), nonce: randomUUID() })
    const res = await fetch(pair.address + '/models')
    assert.equal(res.status, 200)
    await res.json()
  }
  await reset()
  await until(() => f.storage()[bridgeKey]?.workspace.name === '')
  const current = provider.parsePair(f.storage()[bridgeKey])
  assert.equal(current.managedByHelper, true)
  assert.equal(current.session, pair.session)
  f.config(normal, 'late-folder')
  await reset()
  await until(() => f.calls().filter(c => c === 'read folder-request-v1').length >= 3)
  assert.equal(await stopConnector(f.client, current), true)
  await sleep(2700)
  assert.equal(f.storage()[bridgeKey], null)
  assert.equal(f.calls().at(-1), 'stopped')
  assert.equal(f.storage()[folderKey].action, 'reset')
  await free(f.port)
  await helper.stop()
})

test('login failure, occupied port, overlapping clicks and cancellation stay local and retryable', async t => {
  const f = await fixture(t)
  const helper = f.run()
  await helper.ready()
  f.config(normal, 'login')
  await assert.rejects(launchConnector(f.client, 'helper.cmd'), /登录/)
  assert.equal(f.storage()[launchReply].error, 'login')
  const listener = createServer()
  listener.listen(f.port, '127.0.0.1')
  await once(listener, 'listening')
  try {
    f.config()
    await assert.rejects(launchConnector(f.client, 'helper.cmd'), /端口/)
    assert.equal(f.storage()[launchReply].error, 'port')
  } finally { listener.close() }
  assert.equal(f.storage()[bridgeKey], undefined)
  f.config(normal, 'slow')
  f.write(launchRequest, start())
  await until(() => f.calls().filter(call => call === 'model/list').length === 2)
  const latest = await launchConnector(f.client, 'helper.cmd')
  assert.equal(latest.session, f.storage()[bridgeKey].session)
  assert.equal(f.calls().filter(call => call === 'model/list').length, 2)
  await helper.stop()
  f.config(normal, 'hang')
  const restarted = f.run()
  await restarted.ready()
  f.write(launchRequest, start())
  await until(() => f.calls().filter(call => call === 'model/list').length === 3)
  await restarted.stop()
  await free(f.port)
})

test('a crashed CLI leaves no listener and an abruptly terminated helper can be restarted without replay', async t => {
  const f = await fixture(t)
  const helper = f.run()
  await helper.ready()
  f.config(normal, 'crash')
  await assert.rejects(launchConnector(f.client, 'helper.cmd'), /Codex CLI/)
  assert.equal(f.storage()[launchReply].error, 'codex')
  await free(f.port)
  f.config()
  const pair = await launchConnector(f.client, 'helper.cmd')
  const exited = once(helper.child, 'close')
  helper.child.kill('SIGKILL')
  await exited
  await free(f.port)
  const before = f.calls()
  const restarted = f.run()
  await restarted.ready()
  await sleep(600)
  assert.deepEqual(f.calls(), before)
  assert.notEqual((await launchConnector(f.client, 'helper.cmd')).session, pair.session)
  await restarted.stop()
})

test('stop targets one profile, closes its listener, and cannot stop a later helper', async t => {
  const f = await fixture(t)
  const stop = async (wrapper = false) => {
    const child = wrapper
      ? spawn(process.env.ComSpec, ['/d', '/c', 'stop-helper.cmd'], { cwd: dirname(helper), env: f.env, windowsHide: true })
      : spawn(process.execPath, [helper, '--stop'], { cwd: f.root, env: f.env, windowsHide: true })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { output += chunk })
    assert.equal((await once(child, 'close'))[0], 0, output)
    return output
  }
  f.env.FDUNAV_USER_DATA_DIR = join(f.root, 'other')
  const other = f.run()
  await other.ready()
  f.env.FDUNAV_USER_DATA_DIR = f.root
  const first = f.run()
  await first.ready()
  const pair = await launchConnector(f.client, 'helper.cmd')
  const closed = once(first.child, 'close')
  assert.match(await stop(process.platform === 'win32'), /已停止/)
  assert.equal((await closed)[0], 0)
  await free(f.port)
  assert.match(await stop(), /未运行/)
  const restarted = f.run()
  await restarted.ready()
  assert.notEqual((await launchConnector(f.client, 'helper.cmd')).session, pair.session)
  const ended = once(restarted.child, 'close')
  assert.match(await stop(), /已停止/)
  assert.equal((await ended)[0], 0)
  assert.equal(other.child.exitCode, null)
  await other.stop()
})

test('manual install and upgrade require desktop widget consent before making any change', async () => {
  for (const first of [true, false]) for (const approve of [false, true]) {
    const calls = []
    let plugin = first ? null : { enabled: true, manifest: { id, version: '1.3.1' } }
    const client = { async plugins(method) {
      calls.push(method)
      if (method === 'get') return { safeMode: false, installed: plugin ? [plugin] : [] }
      if (method === 'install-directory') plugin = { enabled: false, manifest }
      if (method === 'set-enabled') plugin.enabled = true
    } }
    const task = installPage(client, async prompt => {
      assert.deepEqual(calls, ['get'])
      assert.match(prompt, /桌面组件权限/)
      assert.match(prompt, /设置 → LLM/)
      return approve
    })
    if (approve) {
      await task
      assert.equal(plugin.enabled, true)
      assert.deepEqual(calls, ['get','install-directory','get','set-enabled'])
    } else {
      await assert.rejects(task, /未更改/)
      assert.equal(plugin?.manifest.version, first ? undefined : '1.3.1')
      assert.deepEqual(calls, ['get'])
    }
  }
})

test('Windows portable CLI in a custom folder follows host exits and restarts', { skip: process.platform !== 'win32' }, async t => {
  const f = await fixture(t)
  const dir = join(f.root, '离线版 (测试)')
  const exe = join(dir, 'FduNav.exe')
  const entry = join(dir, 'resources', 'app.asar', 'bin', 'fdunav.cjs')
  mkdirSync(dirname(entry), { recursive: true })
  mkdirSync(join(dir, 'bin'))
  copyFileSync(process.execPath, exe)
  copyFileSync(f.host, entry)
  writeFileSync(join(dir, 'bin', 'fdunav.cmd'), 'exit /b 1')
  delete f.env.FDUNAV_CLI_BIN
  f.env.FDUNAV_INSTALL_DIR = dir
  function startHost() {
    const app = spawn(exe, ['-e', 'process.stdin.resume()'], { cwd: dir, env: f.env, windowsHide: true })
    const closed = once(app, 'close')
    return async () => {
      app.stdin.end()
      await closed
    }
  }
  const helper = f.run()
  let exitHost = async () => {}
  try {
    await helper.ready()
    assert.deepEqual(f.calls(), [])
    exitHost = startHost()
    const pair = await launchConnector(f.client, 'helper.cmd')
    await exitHost()
    const before = f.calls()
    f.write(launchRequest, start())
    await until(() => helper.output().includes('无法连接 FduNav'))
    assert.deepEqual(f.calls(), before)
    exitHost = startHost()
    assert.deepEqual(await launchConnector(f.client, 'helper.cmd'), pair)
    await helper.stop()
  } catch (error) {
    t.diagnostic(f.calls().join(' '))
    t.diagnostic(helper.output())
    throw error
  } finally { await exitHost() }
})
