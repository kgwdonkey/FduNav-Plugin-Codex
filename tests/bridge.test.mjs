import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { parseChat, toolCall } from '../bridge/protocol.mjs'
import { createBridge } from '../bridge/http.mjs'
import { apply, draft, localAddress } from '../fdunav.mjs'
import { mockCodex, pairing } from './mock.mjs'

const target = 'http://127.0.0.1:46357/' + pairing + '/v1'
const body = content => ({ model: 'codex-default', messages: [{ role: 'user', content }] })
const request = content => parseChat(body(content))
const timed = () => AbortSignal.timeout(5000)

test('only accepts the paired IPv4 loopback URL format', async () => {
  assert.ok(localAddress(target))
  for (const address of [target.replace('127.0.0.1', 'localhost'), target.replace('46357', '65536'),
    target.replace('127.0.0.1', '127.0.0.1@evil.invalid'), target + '?query', target + '/chat/completions']) {
    assert.equal(localAddress(address), false)
    assert.throws(() => draft({}, address, 'mock'))
  }
  await assert.rejects(apply({ llm: async () => ({ enabled: true, model: 'changed' }) },
    { model: 'old' }, target, 'mock', true), /已更改/)
})

test('rejects malformed messages, extra tools and tool argument overflow', () => {
  for (const bad of [null, {}, { ...body('hi'), messages: [] }, body({}), body(''),
    { ...body('ok'), model: '--config x' }, { ...body('ok'), tools: [{ type: 'file' }] }]) {
    assert.throws(() => parseChat(bad), { status: 400 })
  }
  assert.throws(() => toolCall({ tool: 'shell', arguments: {} }, []), { status: 502 })
  assert.throws(() => toolCall({ tool: 'fdunav_hello', arguments: { value: '0'.repeat(16001) } },
    [{ name: 'fdunav_hello' }]), { status: 502 })
})

test('API key login, live MCP connections, unlisted models and unexpected tool calls fail closed', async () => {
  await assert.rejects(mockCodex(tmpdir(), 'apiKey').models(timed()), { status: 403 })
  await assert.rejects(mockCodex(tmpdir(), 'mcp').chat(request('ok'), timed(), () => {}), { status: 503 })
  const codex = mockCodex(tmpdir())
  await assert.rejects(codex.chat({ ...request('ok'), model: 'arbitrary' }, timed(), () => {}), { status: 404 })
  await assert.rejects(codex.chat(request('local'), timed(), () => {}), /已中止意外/)
  await assert.rejects(codex.chat(request('unknown'), timed(), () => {}), { status: 502 })
})

test('only emits final text once, including when the phase is absent', async () => {
  for (const input of ['test', 'legacy']) {
    const parts = []
    const result = await mockCodex(tmpdir()).chat(request(input), timed(), delta => parts.push(delta))
    assert.equal(result.text, 'OK')
    assert.deepEqual(parts, input === 'legacy' ? ['OK'] : ['O', 'K'])
    assert.equal(result.usage.total_tokens, 14)
  }
})

test('aborting a request closes the CLI child process', { timeout: 3000 }, async () => {
  const controller = new AbortController()
  let exited
  const codex = mockCodex(tmpdir(), 'chatgpt', child => { exited = once(child, 'exit') })
  const run = codex.chat(request('wait'), controller.signal, () => {})
  setTimeout(() => controller.abort(), 200)
  await assert.rejects(run, { name: 'AbortError' })
  await exited
})

async function serve(t, codex) {
  const server = createBridge(codex, pairing)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  return 'http://127.0.0.1:' + server.address().port + '/' + pairing + '/v1'
}

test('rejects non-paired paths, browsers, bearer headers, non-JSON and oversized bodies', async t => {
  const url = await serve(t, mockCodex(tmpdir()))
  const models = url + '/models'
  for (const headers of [{ Origin: 'https://example.invalid' }, { Authorization: 'Bearer test' }]) {
    const response = await fetch(models, { headers })
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('access-control-allow-origin'), null)
  }
  assert.equal((await fetch(models.replace(pairing, 'wrong'))).status, 404)
  const post = (body, type) => fetch(url + '/chat/completions',
    { method: 'POST', body, headers: { 'Content-Type': type } })
  assert.equal((await post('invalid', 'text/plain')).status, 415)
  assert.equal((await post('invalid', 'application/json')).status, 400)
  assert.equal((await post('0'.repeat(4200000), 'application/json')).status, 413)
  const error = await post(JSON.stringify(body('fail')), 'application/json')
  assert.equal(error.status, 403)
  assert.doesNotMatch(await error.text(), /private fixture data/)
})

test('client disconnect cancels the in-flight model request', { timeout: 4000 }, async t => {
  const started = Promise.withResolvers(), cancelled = Promise.withResolvers()
  const url = await serve(t, { chat: (request, signal) => {
    started.resolve()
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => {
      cancelled.resolve()
      reject(signal.reason)
    }))
  } })
  const client = new AbortController()
  const pending = fetch(url + '/chat/completions', {
    method: 'POST', signal: client.signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body('ok'), stream: true })
  })
  await started.promise
  client.abort()
  await assert.rejects(pending)
  await cancelled.promise
})
