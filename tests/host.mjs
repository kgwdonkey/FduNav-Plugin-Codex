// Run against an unmodified source checkout with Node 24. No Electron UI or real database required.
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { provider, manifest } from '../profile.mjs'
import { readHealth } from '../connector.mjs'
import assets from '../files.json' with {type:'json'}
import { createModelClient } from '../integrations/llm.mjs'
import { test } from 'node:test'
import { once, EventEmitter } from 'node:events'
import assert from 'node:assert/strict'
import { installPage, publishPair } from '../bridge/desktop.mjs'
import { connect, id, draft, apply, bridgeKey, activate } from '../fdunav.mjs'
import { createBridge } from '../bridge/http.mjs'
import { mockCodex, pairing } from './mock.mjs'
import { createServer } from 'node:http'

const terra = provider.preferredModel
if (!process.env.FDUNAV_ROOT) throw Error('请将 FDUNAV_ROOT 设为 FduNav-Desktop 的源码目录。')
const root = pathToFileURL(resolve(process.env.FDUNAV_ROOT, 'src') + '/').href
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'electron') return { shortCircuit: true, url: 'data:text/javascript,export const safeStorage={},net={},app={once(){}},shell={},BrowserWindow={},dialog={},screen={getPrimaryDisplay:()=>({workArea:{x:0,y:0,width:1920,height:1080}}),getDisplayMatching:()=>screen.getPrimaryDisplay()}' }
    const offline = {
      './campus-research': 'export class CampusBudget{};export class CampusResearchService{}',
      './research-reader': 'export function readWebPage(){throw Error("offline")}',
      './web-search': 'export function searchWeb(){throw Error("offline")}'
    }
    if (Object.hasOwn(offline, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + offline[specifier] }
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
const { PluginStorage } = await import(root + 'main/plugin-storage.ts')
const { PluginWidgetManager } = await import(root + 'main/plugin-widgets.ts')
const { authorizeWidgetChannel } = await import(root + 'main/plugin-widget-authorization.ts')
const { PluginRuntime } = await import(root + 'renderer/src/plugins/runtime.ts')
const { PluginConnection } = await import(root + 'plugin-sdk/connection.ts')
const { registerLlmHandlers } = await import(root + 'main/llm.ts')
const { completeLlm } = await import(root + 'main/llm-connection.ts')
const { streamLlmWithTools } = await import(root + 'main/llm-stream.ts')
const { parseSummaryOutput } = await import(root + 'main/notice-summary.ts')
const { parseExtraction } = await import(root + 'shared/daily-report.ts')
const { emptyLlmSettings } = await import(root + 'shared/llm.ts')
const { configuredChatTools } = await import(root + 'main/chat-tools.ts')

test('helper LLM preserves profiles, restores the prior state and rejects failed or stale switches', async t => {
  const { AppDatabase } = await import(root + 'main/database.ts')
  const { LlmSettingsService } = await import(root + 'main/llm-settings.ts')
  if (!LlmSettingsService.prototype.prepareHelperLlm) return t.skip('host has no scoped helper LLM')
  const db = new AppDatabase(':memory:')
  t.after(()=>db.close())
  const service = new LlmSettingsService(db,{})
  let reject = false, beforeReply = ()=>{}
  const server = createServer((req,res)=>{
    assert.equal(req.headers.authorization,undefined)
    assert.equal(req.url,'/v1/chat/completions')
    let body=''
    req.on('data',chunk=>{body+=chunk})
    req.on('end',()=>{
      assert.deepEqual(JSON.parse(body).messages,[{role:'user',content:'Reply with only OK.'}])
      beforeReply()
      res.writeHead(reject ? 400 : 200,{'Content-Type':'application/json'})
      res.end(JSON.stringify({choices:[{message:{content:'OK'}}]}))
    })
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.closeAllConnections();server.close()})
  const url = 'http://127.0.0.1:'+server.address().port+'/v1'
  const attempt = () => service.prepareHelperLlm(id,'Codex')(url,terra,()=>true)
  const original = {...emptyLlmSettings(),baseUrl:'https://example.invalid/v1',model:'first',
    encryptedApiKey:new Uint8Array([17,11,31]),connectionTestPrompt:'Do not send the old test prompt'}
  db.saveLlmSettings(original,null,'First')
  const previous = db.activeLlmProfileId()
  const initial = db.getLlmSettings()
  assert.equal(service.get().enabled,false)
  reject=true
  await assert.rejects(attempt())
  assert.equal(db.listLlmProfiles().profiles.length,1)
  assert.equal(service.get().enabled,false)
  reject=false
  await attempt()
  assert.equal(db.listLlmProfiles().profiles.length,2)
  const own=db.activeLlmProfileId()
  assert.notEqual(own,previous)
  assert.equal(service.get().enabled,true)
  assert.equal(service.get().hasApiKey,false)
  assert.equal(service.get().model,terra)
  assert.deepEqual(db.getLlmSettings(previous),initial)
  service.releaseHelperLlm('other.plugin')
  assert.equal(db.activeLlmProfileId(),own)
  service.releaseHelperLlm(id)
  assert.deepEqual(db.getLlmSettings(),initial)
  assert.equal(service.get().enabled,false)
  beforeReply=()=>service.setEnabled(true)
  await assert.rejects(attempt(),/变化/)
  assert.equal(db.activeLlmProfileId(),previous)
  assert.equal(service.get().enabled,true)
  beforeReply=()=>{}
  await attempt()
  assert.equal(db.activeLlmProfileId(),own)
  assert.equal(db.listLlmProfiles().profiles.length,2)
  service.activateProfile(previous)
  service.releaseHelperLlm(id)
  assert.equal(service.ownsHelperLlm(id),false)
  assert.deepEqual(db.getLlmSettings(),initial)
  assert.equal(service.get().enabled,true)
})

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
  assert.deepEqual(plugin.manifest.permissions, ['llm','widgets'])
  assert.deepEqual(plugin.manifest.widgets, manifest.widgets)
  assert.ok((await store.readme(id)).markdown.includes('Codex'))
  for (const asset of [...assets.page, ...assets.launcher]) {
    assert.ok(await store.asset(id, asset))
  }
  return state
}

test('upstream archive installer, consent, reload, assets and LLM settings replacement', async t => {
  const state = await install(t)
  const runtime = new PluginRuntime(state, {})
  assert.equal(runtime.pages.size, 0)
  assert.equal(runtime.views.size, 1)
  assert.equal(runtime.views.get('settings.llm').entry, 'index.html')
})

test('an app theme does not suppress the user-opened settings widget or grant unrelated access', async t => {
  const state = await install(t)
  state.application = 'local.theme'
  state.installed.push({enabled:true,manifest:{id:state.application,name:'Theme',permissions:[],views:{app:'theme.html'}}})
  const manager = new PluginWidgetManager({getPluginWidgetPreferences() {return null}},()=>state)
  const [widget] = manager.list()
  assert.equal(widget.id,'codex-settings')
  assert.equal(widget.pluginId,id)
  assert.equal(widget.visible,false)
  assert.equal(widget.open,false)
  await manager.restore()
  assert.equal(manager.list()[0].open,false)
  const page = state.installed[0].manifest
  for (const channel of ['llm:get','llm:save','llm:set-enabled','llm:models','llm:test','plugins:storage-set','plugins:storage-get']) {
    assert.equal(authorizeWidgetChannel(page,false,channel,{id}),true)
    assert.equal(authorizeWidgetChannel(page,true,channel,{id}),['llm:get','plugins:storage-get'].includes(channel))
  }
  for (const action of ['setDragRegions','close','navigate']) {
    assert.equal(authorizeWidgetChannel(page,false,'plugins:widgets',{pluginId:id,action}),true)
    assert.equal(authorizeWidgetChannel(page,true,'plugins:widgets',{pluginId:id,action}),false)
  }
  assert.equal(authorizeWidgetChannel(page,false,'plugins:storage-get',{id:'local.other'}),false)
  assert.equal(authorizeWidgetChannel(page,false,'chat:get',{}),false)
  state.safeMode = true
  assert.deepEqual(manager.list(),[])
})

test('real plugin RPC, settings, model list, connection test, summary, daily, SSE and tool round-trip', async t => {
  const state = await install(t)
  const dir = await mkdtemp(join(tmpdir(), 'fdunav-host-test-'))
  let desktop = 'running'
  const session = crypto.randomUUID()
  const server = createBridge(mockCodex(dir), pairing, console.error, {
    session, models:['codex-default','mock-model'], desktop:() => desktop
  })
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
    activeLlmProfileId: () => 'demo',
    listLlmProfiles: () => ({activeProfileId:'demo',profiles:[{id:'demo',name:'示例'}]}),
    getLlmEnabled: () => enabled, setLlmEnabled: value => { enabled = value }
  }, (name, handler) => handlers.set(name, handler))
  const llm = Object.fromEntries(['get', 'setEnabled', 'test', 'models', 'save'].map(name =>
    [name, (...args) => handlers.get('llm:' + (name === 'setEnabled' ? 'set-enabled' : name))({}, ...args)]))
  const runtime = new PluginRuntime(state, { llm })
  const page = runtime.views.get('settings.llm')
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
  assert.equal((await readHealth(client,current,url,session)).state,'online')
  desktop = 'offline'
  assert.equal((await readHealth(client,current,url,session)).state,'cli-only')
  assert.equal((await readHealth(client,current,url,crypto.randomUUID())).state,'mismatch')
  assert.deepEqual(await client.llm('get'),current)
  assert.deepEqual(database.encryptedApiKey,new Uint8Array([1]))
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

test('desktop auto-install and pairing use upstream directories, permissions and plugin storage', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fdunav-install-'))
  t.after(() => rm(dir, {recursive:true, force:true}))
  const store = new PluginStore(dir)
  await store.load()
  const storage = new PluginStorage(join(dir,'storage'))
  const client = {
    async plugins(action, input) {
      if (action === 'install-directory') await store.installDirectory(input)
      else if (action === 'set-enabled') await store.setEnabled(input.id, input.enabled)
      else assert.equal(action, 'get')
      return store.snapshot(false)
    },
    write: (key,value) => storage.set(id, key, value)
  }
  await installPage(client,async () => true)
  await store.reload()
  assert.ok(store.snapshot(false).installed[0].enabled)
  assert.ok(await store.asset(id, 'mark.svg'))
  assert.ok(await store.asset(id, manifest.nativeHelper.entry))
  await assert.rejects(store.asset(id, 'start.mjs'), {code:'ENOENT'})
  await store.setEnabled(id,false)
  await assert.rejects(installPage(client), /禁用/)
  await installPage(client, async () => true)
  assert.ok(store.snapshot(false).installed[0].enabled)
  const address = 'http://127.0.0.1:46357/' + pairing + '/v1'
  await publishPair(client,address,['codex-default',terra],{ name:'',missing:false },'temporary')
  const pair = await storage.get(id,bridgeKey)
  assert.equal(pair.address,address)
  assert.equal(pair.models[1],terra)
})

test('one Terra connection serves all upstream LLM consumers with an in-memory SQLite database', async t => {
  const { AppDatabase } = await import(root + 'main/database.ts')
  const { PluginLlmManager } = await import(root + 'main/plugin-llm.ts')
  const { NoticeSummaryService } = await import(root + 'main/notice-summary.ts')
  const { registerDailyReport } = await import(root + 'main/daily-report.ts')
  const { registerChatHandlers } = await import(root + 'main/chat.ts')
  const { validateCompaction, extractCompactionMemories } = await import(root + 'main/chat-context.ts')
  const { buildReviewPayload, reviewDraft } = await import(root + 'main/chat-review.ts')
  const { localToday } = await import(root + 'shared/calendar.ts')
  const handlers = new Map()
  const register = (name, handler) => handlers.set(name, handler)
  const db = new AppDatabase(':memory:')
  const dir = await mkdtemp(join(tmpdir(), 'fdunav-route-'))
  const server = createBridge(mockCodex(dir, 'terra'), pairing)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections()
    server.close()
    db.close()
    await rm(dir, {recursive:true, force:true, maxRetries:5})
  })
  const address = 'http://127.0.0.1:' + server.address().port + '/' + pairing + '/v1'
  const llm = registerLlmHandlers(db,register)
  const call = async (key,data) => {
    const result = await handlers.get(key)({}, data)
    assert.equal(result.ok,true,result.error)
    return result.data
  }
  const client = { llm: (name,data) => call('llm:'+(name==='setEnabled'?'set-enabled':name),data) }
  const saved = await activate(client, llm.get(), address, terra)
  assert.equal(saved.model,terra)
  assert.equal(saved.hasApiKey,false)
  const user='fixture'
  const accounts={ getState:()=>({status:'signed-in',username:user,lastLogin:1}), sessionEvents:new EventEmitter() }
  db.getAccount=accounts.getState
  const prefs={identity:'student',gender:'other',department:'数学科学学院',educationLevel:'undergraduate',
    grade:2026,major:'数学',campus:'邯郸校区'}
  db.setMessagePreferences(prefs)
  const source={id:'fixture',enabled:true,name:'示例来源'}
  const notice={title:'模拟通知',sourceName:source.name,sourceId:source.id,url:'https://example.invalid/article',published:localToday()}
  const detail={content:'欢迎大家参加讲座',requiresLogin:false}
  const summaryDb = { getAccount:accounts.getState, getMessagePreferences:()=>prefs, getNotice:()=>notice,
    observeNoticeBody(ref,digest){this.digest=digest}, noticeBodyDigest(){return this.digest},
    getNoticeRelevanceChoice:()=>null, getNoticeSummary(){return this.cached},
    saveNoticeSummary(s,url,key,model,summary,relevance){this.cached={model,summary,relevance}} }
  await t.test('notification queue, structured summary, relevance and cache',async () => {
    const service=new NoticeSummaryService(summaryDb,llm,async()=>detail)
    const first=await service.summarize(notice)
    assert.equal(first.content,'讲座通知')
    assert.equal(first.relevance,'related')
    assert.equal(first.model,terra)
    assert.equal((await service.summarize(notice)).cached,true)
  })
  await t.test('daily report extracts evidence, generates overview and advice, then stores the report',async () => {
    db.getSources=()=>[source]
    db.dailyWrite(user,'settings','current',{sources:['notices']})
    const notices={refresh:async()=>({sources:[source],items:[notice]}),detail:async()=>detail}
    registerDailyReport(db,accounts,llm,register,{notices})
    await call('daily:generate')
    const report=db.dailyRead(user,'snapshot',localToday())
    assert.equal(report.aiError,'')
    assert.equal(report.overview,'今天有讲座')
    assert.equal(report.advice[0].text,'提前到场')
    assert.equal(report.items[0].title,'讲座')
  })
  await t.test('original chat handlers, failed turn and successful retry',async () => {
    const research={campus:{state:async()=>({loggedIn:false}),hint:()=>({})},
      settings:{hasSearchKey:()=>false,get:()=>({hasSearchApiKey:false,requestBudgetSeconds:60,maxCampusPages:1})}}
    registerChatHandlers(db,accounts,llm,{},{},{},{},research,register)
    async function perform(name,value) {
      await call(name,value)
      const scope=db.getSelectedChatSession(user).storageKey
      for(let n=0;n<300;n++){
        await new Promise(ok=>setTimeout(ok,15))
        if (!db.getRunningTurn(scope)) return JSON.parse(db.getChatConversation(scope)).at(-1)
      }
      throw Error('chat timed out')
    }
    const failed=await perform('chat:send',{text:'fail',sourceMode:'auto'})
    assert.ok(failed.error)
    const answer=await perform('chat:retry',{turnId:failed.id,text:'重新回答'})
    assert.equal(answer.error,undefined,answer.error)
    assert.equal(answer.reply,'OK')
    assert.equal((await perform('chat:send',{text:'下一个问题',sourceMode:'web'})).reply,'OK')
    assert.ok(configuredChatTools(llm.get().toolDescriptions).some(tool=>tool.function.name==='search_web'))
  })
  const generate=async (system,data) => {
    const result=await streamLlmWithTools(await llm.getConnection(),[
      {role:'system',content:system},{role:'user',content:JSON.stringify(data)}
    ],[],llm.getRequestSignal(),{thinking:'disabled',delays:[]})
    return result.content
  }
  await t.test('chat compaction and memory evidence validation',async () => {
    const answer=await generate('压缩已有内容',{previousSummary:null,turns:['喜欢简洁的回复']})
    const summary=validateCompaction(answer)
    assert.deepEqual(JSON.parse(summary).facts,['模拟事实'])
    const scan=extractCompactionMemories(summary,['喜欢简洁的回复'])
    assert.equal(scan.candidates[0].memory.text,'偏好简洁')
  })
  await t.test('research answer audit and revision via the original review service',async () => {
    const input={question:'说明',draft:'待修订',previousAnswer:null,userTurns:['说明'],context:[],limit:null,
      sources:[],known:new Set(),availableTools:[],budget:{},requiredActions:[],retrievalForbidden:true,runtimeNotices:[]}
    const reviewed=await reviewDraft(input,buildReviewPayload(input),generate)
    assert.equal(reviewed.reviewed,true)
    assert.equal(reviewed.answer,'修订后的内容')
  })
  await t.test('authorized plugin completion, system-only inputs, streaming and permission denial',async () => {
    const manager = new PluginLlmManager(llm, pid=>({permissions:pid==='permitted'?['llmGenerate']:[]}))
    let stream=''
    const sender={isDestroyed:()=>false,send:(channel,event)=> {assert.equal(channel,'plugins:llm-delta');stream+=event.text}}
    const input={requestId:'fixture',messages:[{role:'system',content:'请只回答 OK'}]}
    await assert.rejects(manager.invoke('denied','complete',input,sender),/权限/)
    assert.equal(await manager.invoke('permitted','complete',input,sender),'OK')
    input.messages.push({role:'user',content:'hello'})
    assert.equal(await manager.invoke('permitted','stream',input,sender),'OK')
    assert.equal(stream,'OK')
    manager.dispose()
  })
  await t.test('two independent plugins share the global model via the official SDK and llmGenerate', async child => {
    const { connectPlugin } = await import(root+'plugin-sdk/index.ts')
    const { PluginLlmConnection } = await import(root+'renderer/src/plugins/llm-connection.ts')
    const manager = new PluginLlmManager(llm, () => ({permissions:['llmGenerate']}))
    const subscribers=new Set()
    const sender={isDestroyed:()=>false,send:(topic,event)=>{
      assert.equal(topic,'plugins:llm-delta')
      for (const notify of subscribers) notify(event)
    }}
    const caller = async pid => {
      const bridge=new PluginLlmConnection({
        invoke:async (id,action,value)=>({ok:true,data:await manager.invoke(id,action,value,sender)}),
        onDelta(fn) { subscribers.add(fn); return ()=>subscribers.delete(fn) }
      },pid)
      const {port1,port2}=new MessageChannel()
      const channel=new PluginConnection(port1,(method,[action,data])=>{
        assert.equal(method,'llm')
        return bridge.invoke(action,data)
      },()=>{},()=>bridge.close())
      bridge.subscribe(delta=>channel.signal('llm-delta',delta))
      child.after(()=>channel.close())
      // Only the iframe handshake and Electron IPC endpoints are synthetic.
      const parent={}
      const original=globalThis.window
      globalThis.window={parent,location:{protocol:'fdunav-plugin:',hostname:pid},
        addEventListener(name,handle) {
          assert.equal(name,'message')
          handle({source:parent,ports:[port2],data:{type:'fdunav:connect',apiVersion:manifest.apiVersion,
            pluginId:pid,surface:'plugin.main',state:{}}})
        }, removeEventListener(){} }
      try {
        const sdk=await connectPlugin()
        assert.equal(sdk.pluginId,pid)
        sdk.ready()
        return createModelClient(sdk)
      } finally {
        if (original===undefined) delete globalThis.window
        else globalThis.window=original
      }
    }
    const first=await caller('demo.study'),second=await caller('demo.daily')
    const messages=[{role:'user',content:'hello'}]
    const parts=[]
    const values=await Promise.all([
      first.generate(messages,{requestId:'same'}),
      second.generate(messages,{requestId:'same',onDelta:part=>parts.push(part)})
    ])
    assert.deepEqual(values,['OK','OK'])
    assert.equal(parts.join(''),'OK')
    llm.setEnabled(false)
    await assert.rejects(first.generate(messages),/关闭/)
    manager.dispose()
  })
})
