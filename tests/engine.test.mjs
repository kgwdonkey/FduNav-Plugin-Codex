import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir, mkdtemp, readFile, readdir, realpath, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createEngine} from '../bridge/engine.mjs'

const cli = fileURLToPath(new URL('./mock-cli.mjs',import.meta.url))
const model = 'gpt-6.1-terra'
const user = content=>({role:'user',content})

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(),'fdunav-engine-test-'))
  const controller = new AbortController()
  const state = {scenario:'effort',selected:'',directory,controller,children:[]}
  const engine = createEngine({
    directory, signal:controller.signal, desktop:()=> 'running',readLegacy:()=>state.legacy,
    picker:async signal=>typeof state.selected === 'function' ? state.selected(signal) : state.selected,
    launch(cwd) {
      const env = {SystemRoot:process.env.SystemRoot}
      if (state.expected) env.FIXTURE_CWD = state.expected
      const child = spawn(process.execPath,[cli,state.scenario],{cwd,env,windowsHide:true,stdio:['pipe','pipe','inherit']})
      state.children.push(child)
      state.next?.(child)
      return child
    }
  })
  t.after(async ()=>{
    await engine.stop()
    await rm(directory,{recursive:true,force:true,maxRetries:5})
  })
  return {engine,state}
}

function send({baseUrl,apiKey},content,data={},signal) {
  return fetch(baseUrl+'/chat/completions',{
    method:'POST',redirect:'error',signal,
    headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},
    body:JSON.stringify({model,messages:[user(content)],...data})
  })
}

async function answer(engine,message,options) {
  const response = await send(engine.connection(),message,options)
  assert.equal(response.status,200)
  return (await response.json()).choices[0].message.content
}

test('engine stays dormant, shares startup, rotates credentials and persists only independent effort settings',async t=>{
  const {engine,state:f} = await fixture(t)
  assert.equal(engine.status().running,false)
  assert.equal(f.children.length,0)
  assert.throws(()=>engine.connection(),/先启动/)
  const [start,other] = await Promise.all([engine.start(),engine.start()])
  assert.deepEqual(start,other)
  assert.equal(f.children.length,1)
  assert.deepEqual(start.models,[model,'fast','legacy'])
  assert.equal(start.efforts[model].fallback,'high')
  const first = engine.connection()
  assert.match(first.baseUrl,/^http:\/\/127\.0\.0\.1:\d+\/fdunav\/[0-9a-f-]{36}\/v1$/)
  assert.match(first.apiKey,/^[0-9a-f]{64}$/)
  assert.ok(!first.baseUrl.includes(first.apiKey))
  assert.equal((await fetch(first.baseUrl+'/models')).status,404)
  assert.equal((await send({...first,apiKey:'invalid'},'ok')).status,404)
  assert.equal(f.children.length,1)
  assert.equal(await answer(engine,'sample',{reasoning_effort:'max'}),model+':high')
  assert.equal(await answer(engine,'sample',{model:'fast'}),'fast:low')
  assert.equal(await answer(engine,'sample',{model:'legacy'}),'legacy:omitted')
  await assert.rejects(engine.setEffort(model,'xhigh'),/不支持/)
  await assert.rejects(engine.setEffort('unknown','low'),/不支持/)
  await Promise.all([engine.setEffort(model,'max'),engine.setEffort('fast','minimal')])
  assert.equal(await answer(engine,'sample',{reasoning_effort:'high'}),model+':max')
  const status = await engine.refresh()
  assert.deepEqual(status.preferences,{[model]:'max',fast:'minimal'})
  status.models.length=0
  status.efforts[model].supported.length=0
  assert.deepEqual(engine.status().models,[model,'fast','legacy'])
  assert.ok(engine.status().efforts[model].supported.length)
  assert.ok((await engine.test(model)).elapsedMs>=0)
  await assert.rejects(engine.test('secret'),/选择/)
  const files = await readdir(f.directory)
  assert.deepEqual(files,['reasoning-effort.json'])
  const contents = await readFile(join(f.directory,files[0]),'utf8')
  for (const secret of [first.apiKey,first.baseUrl,f.directory]) {
    assert.ok(!contents.includes(secret))
    assert.ok(!JSON.stringify(engine.status()).includes(secret))
  }
  assert.equal((await engine.stop()).running,false)
  await assert.rejects(send(first,'sample'))
  assert.deepEqual((await engine.start()).preferences,{[model]:'max',fast:'minimal'})
  const second = engine.connection()
  assert.notEqual(second.apiKey,first.apiKey)
  assert.notEqual(second.baseUrl.split('/')[4],first.baseUrl.split('/')[4])
  assert.equal((await send({...second,apiKey:first.apiKey},'sample')).status,404)
  assert.equal(await answer(engine,'sample',{model:'fast'}),'fast:minimal')
})

test('workspace selection only accepts native pick/reset and never forwards paths in public state',async t=>{
  const {engine,state:f} = await fixture(t)
  await engine.start()
  await assert.rejects(engine.workspace(f.directory),/工作区/)
  f.selected = 'relative'
  await assert.rejects(engine.workspace('pick'),/工作区/)
  f.selected = join(f.directory,'课堂笔记')
  await mkdir(f.selected)
  const {workspace} = await engine.workspace('pick')
  assert.deepEqual(workspace,{name:'课堂笔记',missing:false})
  f.expected = await realpath(f.selected)
  assert.equal(await answer(engine,'sample'),model+':high')
  await engine.stop()
  assert.deepEqual((await engine.start()).workspace,workspace)
  f.expected = null
  await rm(f.selected,{recursive:true})
  await answer(engine,'sample')
  assert.equal(engine.status().workspace.missing,true)
  assert.deepEqual((await engine.workspace('reset')).workspace,{name:'',missing:false})
  assert.deepEqual(await readdir(f.directory),[])
})

test('closing during workspace selection invalidates a late picker result',async t=>{
  const {engine,state:f} = await fixture(t)
  await engine.start()
  const selection = Promise.withResolvers()
  f.selected = ()=>selection.promise
  const pending = engine.workspace('pick')
  await assert.rejects(engine.workspace('reset'),/正在选择/)
  await engine.stop()
  selection.resolve(f.directory)
  await assert.rejects(pending,{name:'AbortError'})
  assert.deepEqual(await readdir(f.directory),[])
})

test('login errors and startup cancellation leave no listener and allow retry',async t=>{
  const {engine,state:f} = await fixture(t)
  f.scenario = 'apiKey'
  await assert.rejects(engine.start(),{status:403})
  assert.equal(engine.status().running,false)
  const started = Promise.withResolvers()
  f.next = started.resolve
  f.scenario = 'chatgpt'
  const pending = assert.rejects(engine.start(),{name:'AbortError'})
  const child = await started.promise
  const exited = once(child,'exit')
  await engine.stop()
  await Promise.all([pending,exited])
  assert.deepEqual((await engine.start()).models,['mock-model'])
})

test('cancelled refresh and test close their CLI children without disabling the listener', async t=>{
  const {engine,state:f} = await fixture(t)
  const previous = await engine.start()
  f.scenario='stall'
  for (const run of [signal=>engine.refresh(signal),signal=>engine.test(model,signal)]) {
    const started = Promise.withResolvers()
    f.next=started.resolve
    const request=new AbortController()
    const pending=assert.rejects(run(request.signal),{name:'AbortError'})
    const child=await started.promise
    const exited=once(child,'exit')
    request.abort()
    await Promise.all([pending,exited])
    assert.deepEqual(engine.status(),previous)
  }
  f.scenario='apiKey'
  await assert.rejects(engine.refresh(),{status:403})
  assert.deepEqual(engine.status().models,[])
  assert.deepEqual(engine.status().efforts,{})
  f.scenario='chatgpt'
  assert.deepEqual((await engine.refresh()).models,['mock-model'])
})

test('backend test CLI uses app-server stdio, strips credentials and needs no external helper',async t=>{
  const {state:f} = await fixture(t)
  const engineUrl = new URL('../bridge/engine.mjs',import.meta.url).href
  const script = [
    'import {createEngine} from '+JSON.stringify(engineUrl),
    'const engine=createEngine({directory:process.cwd()})',
    'try {',
    '  const info=await engine.start()',
    '  if (!info.models.includes("gpt-6.1-terra")) throw Error("Missing fixture model")',
    '  await engine.test("gpt-6.1-terra")',
    '} finally { await engine.stop() }'
  ].join('\n')
  const child = spawn(process.execPath,['--input-type=module','-e',script],{
    cwd:f.directory,windowsHide:true,stdio:['ignore','ignore','inherit'],env:{
      SystemRoot:process.env.SystemRoot,FDUNAV_CODEX_BIN:cli,FDUNAV_CLI_TOKEN:'fixture',
      FDUNAV_CLI_PORT:'4567',OPENAI_API_KEY:'fixture',CODEX_API_KEY:'fixture'
    }
  })
  assert.equal((await once(child,'exit'))[0],0)
})

test('engine returns authenticated SSE text, tool requests and tool continuation',async t=>{
  const {engine,state:f} = await fixture(t)
  f.scenario='chatgpt'
  await engine.start()
  const tool={type:'function',function:{name:'list_events',description:'日程',parameters:{type:'object'}}}
  const stream = async content=>{
    const result=await send(engine.connection(),content,{stream:true,model:'mock-model',tools:[tool]})
    assert.equal(result.status,200)
    const chunks=(await result.text()).split('\n\n').filter(value=>value.startsWith('data: '))
    assert.equal(chunks.pop(),'data: [DONE]')
    return chunks.map(item=>JSON.parse(item.slice(6)))
  }
  const text=await stream('sample')
  assert.equal(text.map(item=>item.choices[0]?.delta.content??'').join(''),'OK')
  assert.equal(text.at(-1).usage.total_tokens,14)
  const result=await stream('call')
  const call=result.find(item=>item.choices[0]?.delta.tool_calls)?.choices[0].delta.tool_calls[0]
  assert.equal(call.function.name,'list_events')
  assert.deepEqual(JSON.parse(call.function.arguments),{limit:2})
  assert.equal(result.at(-1).choices[0].finish_reason,'tool_calls')
  assert.equal(await answer(engine,'',{model:'mock-model',tools:[tool],messages:[
    user('call'),{role:'assistant',content:null,tool_calls:[call]},{role:'tool',tool_call_id:call.id,content:'[]'}
  ]}),'没有日程。')
})

test('plugin disposal stops outstanding inference, shuts down HTTP and prevents restart',async t=>{
  const {engine,state:f}=await fixture(t)
  await engine.start()
  const connection=engine.connection()
  const started=Promise.withResolvers()
  f.next=started.resolve
  const pending=assert.rejects(send(connection,'wait'))
  const child=await started.promise
  const exited=once(child,'exit')
  f.controller.abort()
  await Promise.all([pending,exited,engine.stop()])
  assert.equal(engine.status().running,false)
  await assert.rejects(engine.start(),{name:'AbortError'})
  await assert.rejects(send(connection,'sample'))
})

test('a model error stays visible until the same model succeeds again',async t=>{
  const {engine} = await fixture(t)
  await engine.start()
  const result = await send(engine.connection(),'fail')
  assert.equal(result.status,403)
  assert.ok(engine.status().failedModels.includes(model))
  await answer(engine,'sample',{model:'fast'})
  assert.ok(engine.status().failedModels.includes(model))
  await answer(engine,'sample')
  assert.deepEqual(engine.status().failedModels,[])
})

test('legacy effort preferences are reused without importing helper credentials or overriding API 2 changes',async t=>{
  const {engine,state} = await fixture(t)
  state.legacy = {[model]:'max',fast:'minimal','invalid model':'low',address:'http://127.0.0.1:45678/v1'}
  assert.deepEqual((await engine.start()).preferences,{[model]:'max',fast:'minimal'})
  assert.equal(await answer(engine,'sample'),model+':max')
  await engine.setEffort(model,'low')
  await engine.stop()
  assert.equal((await engine.start()).preferences[model],'low')
})
