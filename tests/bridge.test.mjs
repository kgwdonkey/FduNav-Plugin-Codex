import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { parseChat, toolCall } from '../bridge/protocol.mjs'
import { createBridge } from '../bridge/http.mjs'
import { mockCodex, credentials, bridgeFetch } from './mock.mjs'
import { effortOptions, effortPreferences, selectedEffort } from '../effort.mjs'

const body = content => ({ model: 'codex-default', messages: [{ role: 'user', content }] })
const request = content => parseChat(body(content))
const timed = () => AbortSignal.timeout(5000)

test('model effort is selected only from the advertised list and defaults to high when available', () => {
  assert.equal(effortOptions(undefined,'high'),undefined)
  assert.equal(effortOptions([], 'high'),undefined)
  const options = effortOptions(['low',null,'high','high','xhigh','persistent','--unsafe','x\ny'],'low')
  assert.deepEqual(options,{supported:['low','high','xhigh','persistent'],fallback:'high'})
  assert.equal(selectedEffort(options,'persistent'),'persistent')
  assert.equal(selectedEffort(options,'ultra'),'high')
  assert.equal(selectedEffort(effortOptions(['low','medium'],'medium')),'medium')
  assert.equal(selectedEffort(effortOptions(['minimal'],'unknown'),'high'),'minimal')
  assert.equal(selectedEffort(undefined,'high'),undefined)
  assert.deepEqual(effortPreferences({a:'high',b:{level:'low'},'foo/bar':'low',bad:'max\n'}),{a:'high'})
})

test('only the per-turn effort is sent, including automatic model resolution and paginated catalogs',async () => {
  const api = mockCodex(tmpdir(),'effort')
  assert.deepEqual(await api.models(timed()),['codex-default','gpt-6.1-terra','fast','legacy'])
  assert.deepEqual(Object.keys(api.efforts),['gpt-6.1-terra','fast'])
  assert.equal(api.efforts.fast.fallback,'low')
  const chat = async (model,stored) => (await api.chat(
    parseChat({...body('OK'),model,reasoning_effort:'max',effort:'max'}),timed(),()=>{},stored)).text
  assert.equal(await chat('codex-default'), 'gpt-6.1-terra:high')
  const prefs = {'gpt-6.1-terra':'persistent',fast:'minimal',legacy:'high'}
  assert.equal(await chat('codex-default',prefs),'gpt-6.1-terra:persistent')
  assert.equal(await chat('fast',prefs),'fast:minimal')
  assert.equal(await chat('fast',{fast:'high'}),'fast:low')
  assert.equal(await chat('legacy',prefs),'legacy:omitted')
})

test('a loopback instance ID is not a credential, and malformed credentials are rejected', async t => {
  for (const patch of [{apiKey:''},{apiKey:'a'.repeat(63)},{instance:'../'},{instance:undefined}]) {
    assert.throws(()=>createBridge({}, {...credentials,...patch}),/凭据无效/)
  }
  const url = await serve(t, mockCodex(tmpdir()))
  assert.equal((await fetch(url + '/models')).status,404)
  assert.equal((await bridgeFetch(url + '/models',{headers:{Authorization:'Bearer '+'b'.repeat(64)}})).status,404)
  assert.equal((await bridgeFetch(url + '/models')).status,200)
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
  const server = createBridge(codex, credentials)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  return 'http://127.0.0.1:' + server.address().port + '/fdunav/' + credentials.instance + '/v1'
}

test('rejects foreign paths, browsers, incorrect credentials, non-JSON and oversized bodies', async t => {
  const url = await serve(t, mockCodex(tmpdir()))
  const models = url + '/models'
  for (const headers of [{ Origin: 'https://example.invalid' }, { Authorization: 'Bearer test' }]) {
    const response = await bridgeFetch(models, { headers })
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('access-control-allow-origin'), null)
  }
  assert.equal((await bridgeFetch(models.replace(credentials.instance, 'wrong'))).status, 404)
  const post = (body, type) => bridgeFetch(url + '/chat/completions',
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
  const pending = bridgeFetch(url + '/chat/completions', {
    method: 'POST', signal: client.signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body('ok'), stream: true })
  })
  await started.promise
  client.abort()
  await assert.rejects(pending)
  await cancelled.promise
})

test('only inline FduNav images reach Codex and the aggregate host limits still apply', async t => {
  const pic = url => ({type:'image_url',image_url:{url}})
  for (const url of ['file:///c:/sample.png','https://example.invalid/x','data:image/svg+xml;base64,QQ==',
    'data:image/png;base64,?','data:image/png;base64,'+'A'.repeat(3*1024*1024)]) {
    assert.throws(()=>request([pic(url)]),{status:400})
  }
  const image = pic('data:image/png;base64,AA==')
  assert.throws(()=>request(Array(9).fill(image)),{status:400})
  const large = pic('data:image/png;base64,'+'A'.repeat(2300000))
  assert.throws(()=>request(Array(6).fill(large)),{status:400})
  const b = {model:'mock-model',messages:[
    {role:'user',content:[large]}, {role:'assistant',content:'ok'},
    {role:'user',content:[large,{type:'text',text:'inline-image-check'}]}
  ]}
  const url = await serve(t,mockCodex(tmpdir()))
  const result = await bridgeFetch(url+'/chat/completions',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(b)})
  assert.equal(result.status,200)
  assert.equal((await result.json()).choices[0].message.content,'OK')
  assert.throws(()=>parseChat(body('x'.repeat(4194305)),4194305),{status:413})
  assert.throws(()=>request([{type:'localImage',path:'example.png'}]),{status:400})
})
