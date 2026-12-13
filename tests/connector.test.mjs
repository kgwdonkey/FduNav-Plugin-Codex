import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as flush } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { connect, id, codexConfigured, effectiveMode, canRestoreApi, changeService } from '../fdunav.mjs'
import { provider, bridgeKey } from '../profile.mjs'
import { launchConnector, parseHealth, readHealth, readControl, writeControl, stopConnector } from '../connector.mjs'

const { launchRequest, launchReply } = provider.storage
const session = randomUUID()
const address = 'http://127.0.0.1:46357/' + 'a'.repeat(32) + '/v1'
const models = [provider.automaticModel,provider.preferredModel]
const pair = {protocol:1,transport:'codex',address,models,session}
const markers = ['fdunav-health-v1','session-' + session,'desktop-running','cli-ready',...models.map(id => 'model-' + id)]

function fixture(reply, info = pair) {
  let request
  return {
    async write(key, value) {
      assert.equal(key,launchRequest)
      assert.equal(request,undefined)
      assert.deepEqual(Object.keys(value).sort(),['action','nonce','time'])
      assert.equal(value.action,'start')
      assert.match(value.nonce,/^[0-9a-f-]{36}$/)
      assert.ok(Number.isSafeInteger(value.time))
      request = value
    },
    async read(key) {
      if (key === bridgeKey) return info
      assert.equal(key,launchReply)
      return reply(request.nonce)
    }
  }
}

test('start accepts only a fresh acknowledgement and a matching, usable v1 pairing', async () => {
  const ready = nonce => ({nonce,status:'ready',session})
  const answer = await launchConnector(fixture(ready),'helper.cmd')
  assert.equal(answer.address,address)
  assert.deepEqual(answer.models,[provider.preferredModel])
  for (const patch of [{protocol:null},{session:randomUUID()},{transport:'other'},{address:'https://example.invalid'},
    {models:[provider.automaticModel]},{models:[provider.preferredModel]}]) {
    await assert.rejects(launchConnector(fixture(ready,{...pair,...patch}),'helper.cmd'),/配对信息/)
  }
})

test('old replies and repeated starting messages cannot extend either deadline', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1000000})
  for (const began of [false,true]) {
    const client = fixture(nonce => began ? {nonce,status:'starting'} : {nonce:randomUUID(),status:'ready',session})
    let times = 0
    const work = assert.rejects(launchConnector(client,'helper.cmd',() => times++),began ? /超时/ : /helper\.cmd/)
    await flush()
    t.mock.timers.tick(8000)
    await flush()
    t.mock.timers.tick(began ? 53000 : 3000)
    await work
    assert.equal(times,began ? 1 : 0)
  }
})

test('launcher errors expose no returned URLs, local paths or storage details', async () => {
  for (const [error,pattern] of [['login',/登录/],['port',/端口/],[address,/启动失败/],['constructor',/启动失败/]]) {
    const client = fixture(nonce => ({nonce,status:'error',error}))
    await assert.rejects(launchConnector(client,'helper.cmd'),err => pattern.test(err.message) && !err.message.includes(address))
  }
  await assert.rejects(launchConnector({write:async () => {throw Error(address)}},'helper.cmd'),/无法与 FduNav/)
})

test('mode detection requires a matching pairing or verified manual address, not just loopback', () => {
  const local = {enabled:true,hasApiKey:false,baseUrl:address,model:'local-model'}
  const other = address.replace('46357','46998')
  assert.equal(effectiveMode(local,null),'api')
  assert.equal(effectiveMode(local,{...pair,address:other}),'api')
  assert.equal(effectiveMode(local,pair),'codex')
  assert.equal(effectiveMode(local,null,address),'codex')
  assert.equal(effectiveMode({...local,hasApiKey:true},pair,address),'api')
  assert.equal(effectiveMode({...local,enabled:false},pair),'off')
  assert.equal(codexConfigured({...local,enabled:false},null,address),true)
  assert.equal(canRestoreApi({...local,enabled:false},pair),false)
  assert.equal(canRestoreApi({...local,enabled:false},null,address),false)
  assert.equal(canRestoreApi({...local,enabled:false,hasApiKey:true},pair),true)
})

test('global off and API restoration toggle only enabled, stopping Codex protects other connections', async () => {
  const api = {enabled:true,hasApiKey:true,baseUrl:'https://example.invalid',model:'own',chatPrompt:'keep'}
  let settings = {...api}
  const calls = []
  const client = {async llm(action,value) {
    calls.push(action)
    if (action === 'setEnabled') settings.enabled = value
    else assert.equal(action,'get')
    return {...settings}
  }}
  assert.deepEqual(await changeService(client,api,'stop-codex',pair),api)
  const off = await changeService(client,api,'disable-llm',pair)
  assert.deepEqual(off,{...api,enabled:false})
  assert.deepEqual(await changeService(client,off,'restore-api',pair),api)
  assert.deepEqual(calls,['get','get','setEnabled','get','setEnabled'])
  settings = {...api,hasApiKey:false,baseUrl:address}
  assert.equal((await changeService(client,settings,'stop-codex',null)).enabled,true)
  await assert.rejects(changeService(client,api,'stop-codex',pair),/更改/)
  assert.equal((await changeService(client,settings,'stop-codex',pair)).enabled,false)
  await assert.rejects(changeService(client,settings,'restore-api',pair),/核对/)
  assert.equal(settings.enabled,false)
})

test('the pause flag persists without copying the local secret and is bound only to a verified manual URL', async () => {
  const store = new Map()
  const client = {async read(key) {return store.get(key)},async write(key,value) {store.set(key,value)}}
  await writeControl(client,true,address)
  assert.ok(!JSON.stringify([...store]).includes(address))
  assert.deepEqual(await readControl(client,address),{paused:true,verified:address})
  assert.deepEqual(await readControl(client,address.replace('46357','46998')),{paused:true,verified:''})
  await writeControl(client,false,'')
  assert.deepEqual(await readControl(client,address),{paused:false,verified:''})
})

test('only a helper-managed, session-bound bridge can be stopped', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1000000})
  const helper = provider.parsePair({...pair,managedByHelper:true})
  let request, reply
  const client = {
    async write(key,value) {
      assert.equal(key,launchRequest)
      assert.deepEqual(Object.keys(value).sort(),['action','nonce','session','time'])
      assert.equal(value.action,'stop')
      assert.equal(value.session,session)
      request = value
    },
    async read(key) {
      assert.equal(key,launchReply)
      return {nonce:request.nonce,session,status:'stopped',...reply}
    }
  }
  await assert.rejects(stopConnector(client,provider.parsePair(pair)),/手动停止/)
  assert.equal(request,undefined)
  for (const stale of [{nonce:randomUUID()},{session:randomUUID()}]) {
    reply = stale
    const pending = stopConnector(client,helper)
    await flush()
    reply = null
    t.mock.timers.tick(350)
    assert.equal(await pending,true)
  }
  reply = {status:'error',error:'unmanaged'}
  await assert.rejects(stopConnector(client,helper),/手动停止/)
  reply = {nonce:randomUUID()}
  const timeout = assert.rejects(stopConnector(client,helper),/未收到停止确认/)
  await flush()
  t.mock.timers.tick(11000)
  await timeout
})

test('health requires the correct session, desktop process, CLI and model catalog', () => {
  const state = list => parseHealth(list,session).state
  assert.equal(state([...markers].reverse()),'online')
  assert.equal(parseHealth(markers,randomUUID()).state,'mismatch')
  assert.equal(state([...markers,'session-'+randomUUID()]),'mismatch')
  assert.equal(state([...markers,'desktop-offline']),'desktop-unknown')
  assert.equal(state(markers.map(x => x === 'desktop-running' ? 'desktop-offline' : x)),'cli-only')
  assert.equal(state(['fdunav-health-v1','session-'+session,'desktop-offline','cli-offline']),'desktop-offline')
  assert.equal(state(markers.map(x => x === 'cli-ready' ? 'cli-offline' : x)),'cli-offline')
  for (const drop of ['fdunav-health-v1','cli-ready',...markers.slice(4)]) {
    assert.equal(state(markers.filter(x => x !== drop)),'unknown')
  }
  assert.deepEqual(parseHealth([...markers,'failed-gpt-6.1-terra'],session).failed,['gpt-6.1-terra'])
})

test('health is read-only, never probes disabled or non-loopback settings and separates legacy bridges', async () => {
  const settings = {enabled:true,baseUrl:'https://example.invalid',hasApiKey:true,model:'old'}
  const calls = []
  const client = {async llm(action,input) {
    calls.push(action)
    assert.equal(action,'models')
    assert.equal(input.apiKey,'')
    assert.equal(input.clearApiKey,true)
    if (input.baseUrl === address) return models
    assert.equal(input.baseUrl,address+'/health')
    throw Error('HTTP 404')
  }}
  assert.equal((await readHealth(client,{...settings,enabled:false},address,session)).state,'idle')
  assert.equal((await readHealth(client,settings,settings.baseUrl,session)).state,'idle')
  assert.equal(calls.length,0)
  assert.equal((await readHealth(client,settings,address,session)).state,'legacy')
  assert.deepEqual(calls,['models','models'])
  assert.equal((await readHealth({llm:async()=>{throw Error('timeout')}},settings,address,session)).state,'offline')
})

test('health retries the host model lock once and leaves ordinary errors alone', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const busy = '正在获取模型，请等待完成。'
  for (const [answers,state] of [
    [[busy,markers],'online'],
    [[busy,busy],'busy'],
    [['HTTP 404',busy,models],'legacy'],
    [[busy,'HTTP 404',busy],'busy'],
    [['HTTP 502'],'offline'],
    [[busy + address],'offline']
  ]) {
    let calls = 0
    const work = readHealth({async llm() {
      const value = answers[calls++]
      if (typeof value === 'string') throw Error(value)
      return value
    }},{enabled:true},address,session)
    await flush()
    assert.equal(calls,answers[0] === 'HTTP 404' ? 2 : 1)
    t.mock.timers.tick(300)
    const result = await work
    assert.equal(calls,answers.length)
    assert.equal(result.state,state)
    assert.ok(!JSON.stringify(result).includes(address))
  }
})

test('only the LLM settings handshake is accepted and concurrent model queries use the host serially', async t => {
  const parent = {}
  const { port1, port2 } = new MessageChannel()
  t.after(() => { port1.close(); port2.close() })
  let accepted = false
  const client = await connect({parent,location:{protocol:'fdunav-plugin:',hostname:id},
    addEventListener(_name,accept) {
      for (const surface of ['plugin.connect','settings.general','settings.llm']) {
        accept({source:parent,data:{type:'fdunav:connect',apiVersion:1,pluginId:id,surface},ports:[port2]})
        assert.equal(accepted,surface === 'settings.llm')
      }
    },removeEventListener() { accepted = true }})
  let active = 0, peak = 0
  port1.onmessage = async ({data}) => {
    if (data.type !== 'request') return
    peak = Math.max(peak,++active)
    await flush()
    active--
    port1.postMessage({type:'result',id:data.id,ok:true,value:{ok:true,data:models}})
  }
  await Promise.all([client.llm('models'),client.llm('models'),client.llm('models')])
  assert.equal(peak,1)
})
