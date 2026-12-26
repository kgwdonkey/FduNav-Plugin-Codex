// Run against an unmodified source checkout with Node 24. No Electron UI or real database required.
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { provider, manifest, id } from '../profile.mjs'
import { createModelClient } from '../integrations/llm.mjs'
import { createProfiles, read } from '../profiles.mjs'
import { createEngine } from '../bridge/engine.mjs'
import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import assert from 'node:assert/strict'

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
const legacy = await import(root + 'plugin-sdk/legacy-api.ts')
const transport = await import(root + 'plugin-sdk/transport.ts')
const { createContext, Events, pageControls } = await import(root + 'plugin-sdk/context.ts')
const { parsePluginManifest } = await import(root + 'main/plugin-manifest.ts')
const { PluginSecrets } = await import(root + 'main/plugin-secrets.ts')
const { secureStorage } = await import(root + 'main/secure-storage.ts')
const { AppDatabase } = await import(root + 'main/database.ts')
const { registerLlmHandlers } = await import(root + 'main/llm.ts')
const { completeLlm } = await import(root + 'main/llm-connection.ts')
const { streamLlmWithTools } = await import(root + 'main/llm-stream.ts')
const { parseSummaryOutput } = await import(root + 'main/notice-summary.ts')
const { parseExtraction } = await import(root + 'shared/daily-report.ts')
const { emptyLlmSettings } = await import(root + 'shared/llm.ts')
const { configuredChatTools } = await import(root + 'main/chat-tools.ts')

const { safeStorage } = await import('electron')
const fakeVault = new Map()
Object.assign(safeStorage,{
  isAsyncEncryptionAvailable:async()=>true,
  getSelectedStorageBackend:()=> 'fixture',
  async encryptStringAsync(value) {
    const handle=randomBytes(24)
    fakeVault.set(handle.toString('hex'),value)
    return handle
  },
  async decryptStringAsync(handle) {
    const key=handle.toString('hex')
    if (!fakeVault.has(key)) throw Error('Unknown fixture')
    return {result:fakeVault.get(key)}
  }
})

function sdkConnection(t,invoke) {
  const {port1,port2} = new MessageChannel()
  const host = new PluginConnection(transport.portTransport(port1),invoke,()=>{})
  const events = new Events()
  const client = new PluginConnection(transport.portTransport(port2),()=>{},events.receive.bind(events))
  t.after(()=>{client.close();host.close()})
  const sdk=createContext(parsePluginManifest(manifest),client,events)
  return {...sdk,ui:pageControls(client).ui}
}

async function localHost(t,scenario='terra') {
  const directory=await mkdtemp(join(tmpdir(),'fdunav-model-fixture-'))
  const db=new AppDatabase(':memory:')
  const handlers = new Map()
  const register = (name, handler) => handlers.set(name, handler)
  const llm=registerLlmHandlers(db,register)
  const launch=cwd=>spawn(process.execPath,[fileURLToPath(new URL('./mock-cli.mjs',import.meta.url)),scenario],
    {cwd,windowsHide:true,stdio:['pipe','pipe','inherit'],env:{SystemRoot:process.env.SystemRoot}})
  const engine=createEngine({directory,launch,desktop:()=> 'running'})
  t.after(async()=>{
    await engine.stop()
    db.close()
    fakeVault.clear()
    await rm(directory,{recursive:true,force:true,maxRetries:5})
  })
  const reconnect=()=>{
    const stores = {
      storage:new PluginStorage(join(directory,'storage')),
      secret:new PluginSecrets(join(directory,'secrets'),secureStorage)
    }
    const sdk=sdkConnection(t,async (method,[op,input,key,value])=>{
      if (method==='storage') return {ok:true,data:await stores[op][input](id,key,value)}
      assert.equal(method,'host')
      assert.ok(op.startsWith('llm:'))
      return handlers.get(op)({source:'plugin',pluginId:id},input)
    })
    return {sdk,profiles:createProfiles(sdk)}
  }
  const seed=async (enabled=false)=>{
    await llm.save({...emptyLlmSettings(),model:'old',baseUrl:'https://example.invalid/v1',
      apiKey:'previous-key',clearApiKey:false,profileId:null,profileName:'示例',
      chatPrompt:'原聊天提示词',responseLimitMiB:12})
    llm.setEnabled(enabled)
    return db.activeLlmProfileId()
  }
  const signal=AbortSignal.timeout(20000)
  await engine.start(signal)
  return {...reconnect(),db,llm,register,engine,signal,seed,reconnect,
    call:(key,data)=>read(handlers.get(key)({},data))}
}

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
  assert.deepEqual(plugin.manifest, parsePluginManifest(manifest))
  assert.equal(plugin.manifest.apiVersion,2)
  assert.equal(plugin.manifest.nativeHelper,undefined)
  assert.deepEqual(plugin.manifest.widgets, manifest.widgets)
  assert.ok((await store.readme(id)).markdown.includes('Codex'))
  for (const asset of [manifest.main,manifest.views['settings.llm'],'page.js','style.css','appearance.css',
    'mark.svg','README.md','native/base.css','native/app.css','native/llm.css','native/tokens.css',
    'native/LICENSE','native/NOTICE.md']) {
    assert.ok(await store.asset(id, asset))
  }
  for (const retired of ['fdunav-codex-helper.cjs','start.mjs','helper.mjs','start.cmd']) {
    await assert.rejects(store.asset(id,retired),{code:'ENOENT'})
  }
  await store.setEnabled(id,false)
  assert.equal(await store.asset(id,manifest.main),null)
  await store.setEnabled(id,true)
  return store.snapshot(false)
}

test('upstream archive installer, consent, reload, assets and LLM settings replacement', async t => {
  const state = await install(t)
  const runtime = new PluginRuntime(state)
  assert.equal(runtime.pages.size, 0)
  assert.equal(runtime.views.size, 1)
  assert.equal(runtime.views.get('settings.llm').entry, 'index.html')
})

test('widget isolation, lock checks and navigation survive an app theme', async t => {
  const state = await install(t)
  state.application = 'local.theme'
  state.installed.push({enabled:true,manifest:{id:state.application,name:'Theme',apiVersion:2,views:{app:'theme.html'}}})
  const manager = new PluginWidgetManager({getPluginWidgetPreferences() {return null}},()=>state)
  const [widget] = manager.list()
  assert.equal(widget.id,'codex-settings')
  assert.equal(widget.pluginId,id)
  assert.equal(widget.visible,false)
  assert.equal(widget.open,false)
  await manager.restore()
  assert.equal(manager.list()[0].open,false)
  const page = state.installed[0].manifest
  const request = (locked, method, args, pluginId = id) =>
    authorizeWidgetChannel(page,locked,'plugins:request',{pluginId,method,args})
  for (const channel of ['llm:get','llm:save','llm:set-enabled','llm:models','llm:test']) {
    assert.equal(request(false,'host',[channel]),true)
    assert.equal(request(true,'host',[channel]),channel==='llm:get')
  }
  for (const op of ['get','set']) {
    assert.equal(request(false,'storage',['storage',op]),true)
    assert.equal(request(true,'storage',['storage',op]),op==='get')
    assert.equal(request(false,'storage',['storage',op],'other.plugin'),false)
  }
  for (const action of ['setDragRegions','close','navigate']) {
    assert.equal(request(false,'widget',[action]),true)
    assert.equal(request(true,'widget',[action]),false)
  }
  assert.equal(request(false,'call',[id,'snapshot',[],'probe']),true)
  assert.equal(request(true,'call',[id,'snapshot',[],'probe']),false)
  assert.equal(request(false,'call',[id,'snapshot',[],'probe'],'other.plugin'),false)
  const calls=[]
  const sdk=sdkConnection(t,async (method,args)=>{
    calls.push([method,...args])
    return {ok:true,data:undefined}
  })
  await read(sdk.router.open('settings.llm'))
  await read(sdk.router.open('page.chat'))
  await read(sdk.ui.showOriginal())
  await read(sdk.window.widgets.close(widget.id))
  assert.deepEqual(calls,[['navigate','settings.llm'],['navigate','page.chat'],['ui','original'],['widget','close',{id:widget.id}]])
  state.safeMode=true
  assert.deepEqual(manager.list(),[])
})

test('API 2 RPC, separate Bearer profile, model list, summary, daily and streamed tool round-trip',async t=>{
  const {db,llm,engine,profiles,signal,sdk,seed}=await localHost(t,'chatgpt')
  const previous=await seed()
  const prior=db.getLlmSettings()
  const before=await profiles.inspect()
  const connection=engine.connection()
  assert.ok((await engine.test('mock-model',signal)).elapsedMs>=0)
  assert.deepEqual(await profiles.inspect(),before)
  await profiles.takeover(before,connection,'mock-model',signal)
  const {settings:saved,ownsGlobal,temporaryId,activeProfileId}=await profiles.status()
  assert.ok(ownsGlobal && saved.enabled && saved.hasApiKey)
  assert.notEqual(temporaryId,previous)
  assert.equal(temporaryId,activeProfileId)
  assert.equal(saved.chatPrompt,prior.chatPrompt)
  assert.equal(saved.responseLimitMiB,12)
  assert.deepEqual(db.getLlmSettings(previous),prior)
  assert.ok(!JSON.stringify(saved).includes(connection.apiKey))
  const input={...saved,profileId:temporaryId,apiKey:'',clearApiKey:false}
  assert.deepEqual(await read(sdk.host.llm.models(input)),['codex-default','mock-model'])
  assert.ok((await read(sdk.host.llm.test({...input,connectionTestPrompt:'Reply with only OK.'}))).elapsedMs>=0)
  await assert.rejects(read(sdk.host.llm.models({...input,profileId:previous})),/更换接口站点/)
  const conn=await llm.getConnection()
  assert.ok(conn.apiKey===connection.apiKey)
  assert.equal(conn.baseUrl,connection.baseUrl)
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

  await profiles.restore()
  assert.deepEqual(await profiles.inspect(),before)
  assert.deepEqual(db.getLlmSettings(),prior)
  assert.deepEqual(await read(sdk.storage.keys()),[])
})

test('profiles preserve the old key, revert only pending prompt edits after restart and respect manual changes',async t=>{
  const {db,llm,engine,profiles,signal,sdk,seed,reconnect}=await localHost(t)
  const originalId=await seed(true)
  const initial=await profiles.inspect()
  const priorKey=db.getLlmSettings().encryptedApiKey
  const connection=engine.connection()
  await profiles.takeover(initial,connection,terra,signal)
  const previous=await profiles.inspect()
  const tool=Object.keys(previous.settings.toolDescriptions)[0]
  const changes={chatPrompt:'临时提示词',dailyInstructions:'临时日报',responseLimitMiB:24,
    toolDescriptions:{[tool]:'临时工具说明'}}
  await profiles.save(previous,'mock-model',changes,signal)
  const saved=await profiles.inspect()
  assert.equal(saved.settings.model,'mock-model')
  assert.equal(saved.settings.responseLimitMiB,24)
  assert.equal(saved.settings.toolDescriptions[tool],'临时工具说明')
  assert.ok((await llm.getConnection()).apiKey===connection.apiKey)
  const keys=await read(sdk.storage.keys())
  assert.equal(keys.length,1)
  const stored=JSON.stringify(await read(sdk.storage.get(keys[0])))
  for (const value of ['previous-key',connection.apiKey,changes.chatPrompt,changes.dailyInstructions]) {
    assert.ok(!stored.includes(value))
  }
  assert.equal((await read(sdk.storage.secrets.keys())).length,1)
  await llm.save({...saved.settings,profileId:saved.activeProfileId,apiKey:'',clearApiKey:false,chatPrompt:'用户新设置'})
  await assert.rejects(profiles.save(saved,terra,{responseLimitMiB:16},signal),/变化/)
  await engine.stop()
  const restarted=reconnect()
  await restarted.profiles.restore()
  const restored=await restarted.profiles.status()
  assert.equal(restored.activeProfileId,originalId)
  assert.equal(restored.ownsGlobal,false)
  assert.equal(restored.profiles.length,1)
  assert.deepEqual(restored.settings,{...initial.settings,chatPrompt:'用户新设置'})
  assert.deepEqual(db.getLlmSettings().encryptedApiKey,priorKey)
  assert.ok((await llm.getConnection()).apiKey==='previous-key')
  assert.deepEqual(await read(restarted.sdk.storage.keys()),[])
  assert.deepEqual(await read(restarted.sdk.storage.secrets.keys()),[])
})

test('stale, cancelled and unavailable-storage takeovers leave the active profile and key unchanged',async t=>{
  const {db,llm,engine,profiles,signal,sdk,seed}=await localHost(t)
  await seed()
  const original=db.getLlmSettings()
  const stale=await profiles.inspect()
  const connection=engine.connection()
  llm.setEnabled(true)
  const current=await profiles.inspect()
  await assert.rejects(profiles.takeover(stale,connection,terra,signal),/变化/)
  await assert.rejects(profiles.takeover(current,connection,terra,AbortSignal.abort()),{name:'AbortError'})
  const available=safeStorage.isAsyncEncryptionAvailable
  try {
    safeStorage.isAsyncEncryptionAvailable=async()=>false
    await assert.rejects(profiles.takeover(current,connection,terra,signal),/安全存储/)
  } finally {
    safeStorage.isAsyncEncryptionAvailable=available
  }
  assert.deepEqual(await profiles.inspect(),current)
  assert.deepEqual(db.getLlmSettings(),original)
  assert.deepEqual(await read(sdk.storage.keys()),[])
})

test('empty installations clear credentials and reuse a single dormant profile across repeated takeovers',async t=>{
  const {db,engine,profiles,signal}=await localHost(t)
  let dormantId=null
  for (let i=0;i<2;i++) {
    await profiles.takeover(await profiles.inspect(),engine.connection(),terra,signal)
    const active=await profiles.status()
    assert.ok(active.ownsGlobal)
    if (dormantId) assert.equal(active.temporaryId,dormantId)
    await profiles.restore()
    const state=await profiles.status()
    assert.ok(profiles.dormant(state.current))
    assert.equal(state.profiles.length,1)
    assert.equal(state.settings.enabled,false)
    assert.equal(state.settings.hasApiKey,false)
    assert.equal(db.getLlmSettings().encryptedApiKey,null)
    assert.ok(!state.settings.baseUrl.includes('/fdunav/'))
    dormantId=state.activeProfileId
  }
})

test('a manually selected profile stays active, and a manually edited Codex profile is not overwritten',async t=>{
  const {llm,engine,profiles,signal,seed}=await localHost(t)
  const prior=await seed(true)
  await profiles.takeover(await profiles.inspect(),engine.connection(),terra,signal)
  llm.activateProfile(prior)
  await profiles.restore()
  const restored=await profiles.inspect()
  assert.equal(restored.activeProfileId,prior)
  assert.equal(restored.profiles.length,1)
  await profiles.takeover(restored,engine.connection(),terra,signal)
  const current=await profiles.inspect()
  await llm.save({...current.settings,profileName:'手动保留',profileId:current.activeProfileId,
    baseUrl:'https://example.invalid/v1',apiKey:'',clearApiKey:true})
  const manual=await profiles.inspect()
  await profiles.restore()
  assert.deepEqual(await profiles.inspect(),manual)
  assert.match((await profiles.status()).recovery,/手动修改/)
})

test('one Terra connection serves all upstream LLM consumers with an in-memory SQLite database', async t => {
  const { PluginLlmManager } = await import(root + 'main/plugin-llm.ts')
  const { NoticeSummaryService } = await import(root + 'main/notice-summary.ts')
  const { registerDailyReport } = await import(root + 'main/daily-report.ts')
  const { registerChatHandlers } = await import(root + 'main/chat.ts')
  const { validateCompaction, extractCompactionMemories } = await import(root + 'main/chat-context.ts')
  const { buildReviewPayload, reviewDraft } = await import(root + 'main/chat-review.ts')
  const { localToday } = await import(root + 'shared/calendar.ts')
  const {db,llm,engine,profiles,signal,register,call}=await localHost(t)
  await profiles.takeover(await profiles.inspect(),engine.connection(),terra,signal)
  const saved=llm.get()
  assert.equal(saved.model,terra)
  assert.ok(saved.hasApiKey)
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
  const clients = new Map()
  const manager = new PluginLlmManager(llm,pid=>clients.get(pid).manifest,(pid,requestId,text)=>{
    clients.get(pid).signal('stream:'+requestId,text)
  })
  t.after(()=>manager.dispose())
  const caller = (pid,version,permissions=[])=>{
    const manifest = parsePluginManifest({id:pid,name:pid,version:'1.0.0',apiVersion:version,
      pages:[{id:'demo',title:'Example',entry:'index.html'}],...(version===1 ? {permissions} : {})})
    const events = new Events()
    const {port1,port2} = new MessageChannel()
    const invoke = async (method,[op,input])=>{
      assert.equal(method,'model')
      return {ok:true,data:await manager.invoke(pid,op,input)}
    }
    const host = transport.portTransport(port1)
    const page = transport.portTransport(port2)
    const channel = version===1
      ? legacy.legacyPage(manifest,'plugin.demo',host,invoke,()=>{},()=>{})
      : new PluginConnection(host,invoke,()=>{})
    clients.set(pid,{manifest,signal:channel.signal.bind(channel)})
    t.after(()=>channel.close())
    const sdk = version===1
      ? legacy.legacyClient(legacy.legacyHandshake(manifest,'plugin.demo',{},false),page)
      : createContext(manifest,new PluginConnection(page,()=>{},events.receive.bind(events)),events)
    sdk.ready?.()
    return createModelClient(sdk)
  }
  const first=caller('demo.study',1,['llmGenerate'])
  const second=caller('demo.daily',2)
  const messages=[{role:'system',content:'请只回答 OK'}]
  await t.test('v1 compatibility enforces llmGenerate and supports system-only input and streaming',async()=>{
    await assert.rejects(caller('demo.denied',1).generate(messages),/插件请求无效/)
    assert.equal(await first.generate(messages),'OK')
    const output=[]
    assert.equal(await first.generate(messages,{onDelta:part=>output.push(part)}),'OK')
    assert.equal(output.join(''),'OK')
  })
  await t.test('SDK inline images remain in memory for regular and streaming requests',async()=>{
    const image = {type:'image_url',image_url:{url:'data:image/png;base64,AA=='}}
    const messages=[{role:'user',content:[image]},
      {role:'user',content:[image,{type:'text',text:'inline-image-check'}]}]
    assert.equal(await second.generate(messages),'OK')
    const deltas=[]
    assert.equal(await first.generate(messages,{onDelta:piece=>deltas.push(piece)}),'OK')
    assert.equal(deltas.join(''),'OK')
  })
  await t.test('v1 and v2 share the global model with separate stream events and request IDs',async()=>{
    const output=[]
    const values=await Promise.all([
      first.generate(messages,{requestId:'same'}),
      second.generate(messages,{requestId:'same',onDelta:part=>output.push(part)})
    ])
    assert.deepEqual(values,['OK','OK'])
    assert.equal(output.join(''),'OK')
    llm.setEnabled(false)
    await assert.rejects(first.generate(messages),/关闭/)
    await assert.rejects(second.generate(messages),/关闭/)
  })
  await profiles.restore()
  assert.equal(llm.get().enabled,false)
  assert.equal(llm.get().hasApiKey,false)
})
