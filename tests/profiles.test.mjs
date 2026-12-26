import {createController,activate} from '../backend.mjs'
import {tmpdir} from 'node:os'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {resolve} from 'node:path'
import {createProfiles, mergeEdits, read} from '../profiles.mjs'

const signal = new AbortController().signal
const initialKey = 'fixture-user-credential'
const connection = {
  baseUrl:'http://127.0.0.1:19342/fdunav/' + randomUUID() + '/v1',
  apiKey:'ab'.repeat(32)
}
const prompts = {
  summaryPrompt:'fixture-summary',chatPrompt:'fixture-chat',connectionTestPrompt:'fixture-test',
  dailyExtractPrompt:'fixture-extract',dailyGenerationPrompt:'fixture-generate',dailyInstructions:'fixture-daily',
  toolDescriptions:{remember:'fixture-remember',recall:'fixture-recall'}
}

async function loadHost(directory) {
  const {build} = await import('esbuild')
  const {outputFiles} = await build({
    platform:'node',bundle:true,format:'esm',write:false,
    stdin:{resolveDir:resolve(directory,'src'),contents:`
      export {AppDatabase} from './main/database'
      export {LlmSettingsService} from './main/llm-settings'
    `}
  })
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
}

const host = process.env.FDUNAV_ROOT && await loadHost(process.env.FDUNAV_ROOT)

function modelService(t) {
  if (host) {
    const db = new host.AppDatabase(':memory:')
    t.after(()=>db.close())
    const service = new host.LlmSettingsService(db,{
      available:async ()=>true,encrypt:async text=>Buffer.from(text),decrypt:async bytes=>Buffer.from(bytes).toString()
    })
    return {service,key:id=>Buffer.from(db.getLlmSettings(id)?.encryptedApiKey ?? []).toString()}
  }
  const rows = new Map()
  let selected = null, enabled = false, shared = structuredClone(prompts)
  const service = {
    get() {
      const row = rows.get(selected)
      return {...shared,enabled,baseUrl:row?.baseUrl ?? '',model:row?.model ?? '',
        hasApiKey:!!row?.apiKey,responseLimitMiB:row?.responseLimitMiB ?? 64}
    },
    listProfiles() {
      const profiles = [...rows.values()].map(({apiKey,...row})=>({...row,hasApiKey:!!apiKey}))
      return {profiles,activeProfileId:selected}
    },
    save(input) {
      const {profileId=selected,baseUrl,model,responseLimitMiB,apiKey,clearApiKey} = input
      const row = rows.get(profileId)
      if (profileId !== null && !row) throw Error('配置不存在。')
      const id = profileId ?? randomUUID(), name = input.profileName ?? row?.name ?? '默认配置'
      if ([...rows.values()].some(item=>item.id!==id && item.name===name)) throw Error('配置名称已存在。')
      if (row?.apiKey && !apiKey && !clearApiKey && new URL(row.baseUrl).origin!==new URL(baseUrl).origin) {
        throw Error('更换接口站点需要新密钥。')
      }
      rows.set(id,{id,name,baseUrl,model,responseLimitMiB,apiKey:clearApiKey ? '' : apiKey || row?.apiKey || ''})
      shared = Object.fromEntries(Object.keys(prompts).map(k=>[k,input[k]]))
      selected ??= id
      return this.get()
    },
    setEnabled(value) { enabled = value; return this.get() },
    activateProfile(id) {
      if (!rows.has(id)) throw Error('配置不存在。')
      selected = id
      return this.get()
    },
    removeProfile(id) {
      if (selected===id || !rows.delete(id)) throw Error('无法删除当前或缺失的档案。')
    }
  }
  return {service,key:id=>rows.get(id)?.apiKey ?? ''}
}

async function fixture(t,{empty=false,enabled=false}={}) {
  const {service,key} = modelService(t)
  async function userSave(overrides) {
    const current = service.get()
    await service.save({...current,apiKey:'',clearApiKey:false,...overrides})
  }
  if (!empty) await userSave({...prompts,toolDescriptions:{...service.get().toolDescriptions,...prompts.toolDescriptions},
    profileId:null,profileName:'Initial',model:'first',baseUrl:'https://example.invalid/v1',apiKey:initialKey,responseLimitMiB:12})
  service.setEnabled(enabled)
  const data = new Map(), secrets = new Map(), writes = []
  let stopped = false, stopAt, refuse, after
  function rpc(name, action, write=false) {
    return async (...args)=>{
      if (stopped) return {ok:false,error:'interrupted'}
      if (refuse===name) {
        refuse = undefined
        return {ok:false,error:'refused ' + name}
      }
      let result
      try {
        result = structuredClone(await action(...structuredClone(args)))
      } catch (error) {
        return {ok:false,error:error.message}
      }
      if (write) {
        writes.push(name)
        await after?.(name)
        if (writes.length===stopAt) {
          stopped = true
          return {ok:false,error:'interrupted'}
        }
      }
      return {ok:true,data:result}
    }
  }
  const storage = (name,map)=>({
    get:rpc(name+'.get',key=>map.get(key) ?? null),
    set:rpc(name+'.set',(key,value)=>{
      if (map===secrets && (typeof value!=='string' || Buffer.byteLength(value)>65536)) throw Error('密钥值过大')
      map.set(key,JSON.parse(JSON.stringify(value)))
    },true),
    delete:rpc(name+'.delete',key=>{ map.delete(key) },true)
  })
  const methods = ['get','listProfiles','save','activateProfile','removeProfile','setEnabled']
  const llm = Object.fromEntries(methods.map(name=>[name,rpc('llm.'+name,service[name].bind(service),
    !['get','listProfiles'].includes(name))]))
  const ctx = {host:{llm},storage:{...storage('storage',data),secrets:storage('secrets',secrets)}}
  const api = createProfiles(ctx)
  const before = await api.inspect()
  return {
    api,ctx,before,data,secrets,writes,key,service,userSave,
    takeover:(request=signal)=>api.takeover(before,connection,'mock',request),
    save:async (text,model='updated',edits={})=>api.save(await api.inspect(),model,
      {chatPrompt:text,toolDescriptions:{remember:text+'-tool'},responseLimitMiB:16,...edits},signal),
    stopAfter(n) { stopAt = writes.length+n },
    refuseNext(name) { refuse = name },
    after(callback) { after = callback },
    restart() { stopped = false; stopAt = after = refuse = undefined; return createProfiles(ctx) }
  }
}

async function restored(f, expected=f.before) {
  const api = f.restart()
  await api.restore()
  assert.deepEqual(await api.inspect(),expected)
  assert.equal(f.key(f.before.activeProfileId),initialKey)
  assert.equal(f.data.size,0)
  assert.equal(f.secrets.size,0)
  const count = f.writes.length
  await f.restart().restore()
  assert.equal(f.writes.length,count)
}

for (const enabled of [false,true]) test('restore preserves the prior profile, key and enabled='+enabled,async t=>{
  const f = await fixture(t,{enabled})
  await f.takeover()
  const state = await f.api.status()
  assert.ok(state.ownsGlobal && state.settings.enabled)
  assert.notEqual(state.activeProfileId,f.before.activeProfileId)
  assert.equal(f.key(state.activeProfileId),connection.apiKey)
  assert.equal(f.key(f.before.activeProfileId),initialKey)
  await f.save('first-private')
  await f.save('second-private','last')
  assert.equal(f.key(state.activeProfileId),connection.apiKey)
  const plain = JSON.stringify([...f.data])
  const all = JSON.stringify([await f.api.status(),plain,[...f.secrets]])
  for (const key of [initialKey,connection.apiKey]) assert.ok(!all.includes(key))
  for (const value of ['first-private','second-private','fixture-chat','fixture-remember']) assert.ok(!plain.includes(value))
  await restored(f)
})

test('the first profile stays disabled without a credential and is reused on the next connection',async t=>{
  const f = await fixture(t,{empty:true})
  let id
  for (let i=0;i<2;i++) {
    const api = f.restart()
    await api.takeover(await api.inspect(),connection,'mock',signal)
    const active = await api.status()
    assert.ok(active.ownsGlobal && active.settings.enabled)
    id ??= active.activeProfileId
    assert.equal(active.activeProfileId,id)
    await api.restore()
    const state = await api.status()
    assert.equal(state.profiles.length,1)
    assert.ok(api.dormant(state.current))
    assert.equal(state.settings.enabled,false)
    assert.equal(f.key(id),'')
    assert.equal(f.data.size,0)
    assert.equal(f.secrets.size,0)
  }
})

test('an explicitly removed prior profile is not recreated and the bridge key is cleared',async t=>{
  const f = await fixture(t,{enabled:true})
  await f.takeover()
  f.service.removeProfile(f.before.activeProfileId)
  await f.api.restore()
  const result = await f.api.status()
  assert.equal(result.settings.enabled,false)
  assert.equal(result.settings.hasApiKey,false)
  assert.ok(f.api.dormant(result.current))
  assert.ok(result.recovery)
})

test('manual edits to global prompts and individual tools survive cleanup',async t=>{
  const f = await fixture(t)
  await f.takeover()
  await f.save('temporary','mock',{summaryPrompt:'temporary-summary'})
  const manual = {chatPrompt:'user-change',toolDescriptions:{...f.service.get().toolDescriptions,recall:'user-recall'}}
  await f.userSave(manual)
  const expected = structuredClone(f.before)
  expected.settings.chatPrompt = manual.chatPrompt
  expected.settings.toolDescriptions.recall = 'user-recall'
  await restored(f,expected)
})

test('after two confirmed edits the user may explicitly choose the earlier prompt again',async t=>{
  const f = await fixture(t)
  await f.takeover()
  await f.save('first')
  await f.save('second')
  const manual = {chatPrompt:'first',toolDescriptions:{...f.service.get().toolDescriptions,remember:'first-tool'}}
  await f.userSave(manual)
  const expected = structuredClone(f.before)
  expected.settings.chatPrompt = manual.chatPrompt
  expected.settings.toolDescriptions.remember = manual.toolDescriptions.remember
  await restored(f,expected)
})

test('switching to another profile keeps the selection and switch while removing temporary prompt edits',async t=>{
  const f = await fixture(t)
  await f.takeover()
  await f.save('temporary')
  await f.userSave({profileId:null,profileName:'Third',baseUrl:'https://third.invalid/v1',model:'third',
    apiKey:'third-key',responseLimitMiB:7})
  const other = f.service.listProfiles().profiles.find(p=>p.name==='Third')
  f.service.activateProfile(other.id)
  await f.userSave({summaryPrompt:'user-override'})
  await f.restart().restore()
  const result = await f.api.status()
  assert.equal(result.activeProfileId,other.id)
  assert.equal(result.profiles.length,2)
  assert.deepEqual(result.current,other)
  assert.deepEqual(result.profiles.find(p=>p.id===f.before.activeProfileId),f.before.current)
  assert.equal(result.settings.enabled,true)
  assert.equal(result.settings.summaryPrompt,'user-override')
  assert.equal(result.settings.chatPrompt,prompts.chatPrompt)
  assert.equal(result.settings.toolDescriptions.remember,prompts.toolDescriptions.remember)
  assert.equal(f.key(other.id),'third-key')
  assert.equal(f.key(f.before.activeProfileId),initialKey)
  assert.equal(f.data.size+f.secrets.size,0)
})

test('a manual switch-off between profile activation and verification must not be reversed',async t=>{
  const f = await fixture(t,{enabled:true})
  f.after(name=>{
    if (name==='llm.activateProfile' && f.service.listProfiles().activeProfileId!==f.before.activeProfileId) {
      f.service.setEnabled(false)
    }
  })
  await assert.rejects(f.takeover())
  assert.equal(f.service.get().enabled,false)
  const expected = structuredClone(f.before)
  expected.settings.enabled = false
  await restored(f,expected)
})

test('late manual edits of a non-current temporary profile prevent deletion',async t=>{
  const f = await fixture(t)
  await f.takeover()
  await f.save('temporary')
  const temporary = f.service.listProfiles().activeProfileId
  f.service.activateProfile(f.before.activeProfileId)
  let changed
  f.after(async name=>{
    if (name!=='secrets.delete' || changed) return
    await f.userSave({profileId:temporary,profileName:'Retained',model:'retained',
      baseUrl:'https://replacement.invalid/v1',apiKey:'replacement-key'})
    changed = f.service.listProfiles().profiles.find(p=>p.id===temporary)
  })
  try {
    await f.api.restore()
  } catch (error) {
    assert.match(error.message,/变化|修改/)
  }
  assert.ok(changed)
  await f.restart().restore()
  const checked = await f.api.inspect()
  assert.equal(checked.activeProfileId,f.before.activeProfileId)
  assert.deepEqual(checked.profiles.find(p=>p.id===temporary),changed)
  assert.equal(f.key(temporary),'replacement-key')
  assert.equal(f.key(f.before.activeProfileId),initialKey)
})

test('a refused prompt backup or an unavailable secret store never discards recovery data',async t=>{
  const f = await fixture(t)
  await f.takeover()
  const active = await f.api.inspect()
  f.refuseNext('secrets.set')
  await assert.rejects(f.save('rejected'))
  assert.deepEqual(await f.api.inspect(),active)
  await f.save('first')
  f.refuseNext('secrets.get')
  await assert.rejects(f.api.restore())
  assert.ok(f.data.size && f.secrets.size)
  await restored(f)
})

for (const manual of [{profileName:'Renamed'},{model:'changed'},{responseLimitMiB:33},{clearApiKey:true},
  {baseUrl:'https://replacement.invalid/v1',apiKey:'changed-key'}]) {
  test('recovery never overwrites or removes a manually changed '+Object.keys(manual)[0],async t=>{
    const f = await fixture(t)
    await f.takeover()
    await f.userSave(manual)
    const before = await f.api.inspect()
    const api = f.restart()
    await api.restore()
    assert.deepEqual(await api.inspect(),before)
    assert.ok((await api.status()).recovery)
    assert.equal(f.data.size,0)
  })
}

test('restoration respects a deliberate switch-off and a stale takeover never writes',async t=>{
  const f = await fixture(t,{enabled:true})
  f.service.setEnabled(false)
  await assert.rejects(f.takeover())
  assert.deepEqual(f.writes,[])
  f.service.setEnabled(true)
  await f.takeover()
  f.service.setEnabled(false)
  const expected = structuredClone(f.before)
  expected.settings.enabled = false
  await restored(f,expected)
})

test('an invalid journal stops recovery before it mutates the host',async t=>{
  const f = await fixture(t)
  await f.takeover()
  const [key,record] = [...f.data][0]
  f.data.set(key,{...record,url:'https://example.invalid/v1'})
  const before = await f.api.inspect()
  await assert.rejects(f.restart().restore())
  assert.deepEqual(await f.api.inspect(),before)
})

test('credentials, identity, enablement and unknown tool keys are never prompt edits',()=>{
  for (const edits of [{apiKey:'blocked'},{profileId:null},{enabled:false},{baseUrl:'blocked'},
    {toolDescriptions:{unknown:'blocked'}},{toolDescriptions:{constructor:'blocked'}}]) {
    assert.throws(()=>mergeEdits(prompts,edits))
  }
  assert.equal(mergeEdits(prompts,{chatPrompt:' edit '}).chatPrompt,'edit')
  assert.equal(prompts.chatPrompt,'fixture-chat')
  return assert.rejects(read(Promise.resolve({ok:false,error:'denied'})),/denied/)
})

test('cancellation immediately after profile creation rolls back before enabling the bridge',async t=>{
  const f = await fixture(t)
  const controller = new AbortController()
  f.after(name=>{ if (name==='llm.save') controller.abort() })
  await assert.rejects(f.takeover(controller.signal))
  assert.ok(!f.writes.includes('llm.setEnabled'))
  await restored(f)
})

for (const failed of ['storage.set','llm.save','llm.activateProfile','llm.setEnabled']) {
  test('a refused '+failed+' leaves the prior settings intact',async t=>{
    const f = await fixture(t)
    f.refuseNext(failed)
    await assert.rejects(f.takeover())
    assert.deepEqual(await f.api.inspect(),f.before)
    await restored(f)
  })
}

const phases = [
  ['takeover',f=>f.takeover()],
  ['first prompt edit',f=>f.save('first-private')],
  ['replacement prompt edit',f=>f.save('second-private','last')],
  ['restore',f=>f.api.restore()]
]
for (const [index,[label,action]] of phases.entries()) {
  test('restart recovers after every durable write during '+label,async t=>{
    async function start() {
      const f = await fixture(t)
      for (const [,prepare] of phases.slice(0,index)) await prepare(f)
      return f
    }
    const sample = await start()
    const position = sample.writes.length
    await action(sample)
    const writes = sample.writes.slice(position)
    assert.ok(writes.length)
    for (const [step,name] of writes.entries()) {
      await t.test('interrupt #'+(step+1)+' '+name,async ()=>{
        const f = await start()
        f.stopAfter(step+1)
        await assert.rejects(action(f),/interrupted/)
        await restored(f)
      })
    }
  })
}

function controlled(f, test, catalog = ['mock']) {
  const life = new AbortController()
  let running = false
  const calls = []
  const ctx = {...f.ctx, plugin:{signal:life.signal}, events:{emit:async name=>calls.push(name)}}
  const engine = {
    status:()=>({running,models:running?catalog:[]}),
    start:async()=>{running=true;calls.push('start')},
    connection:()=>connection,
    test:async(model,signal)=>{calls.push('test');return test?.(model,signal)},
    stop:async()=>{running=false;calls.push('stop')}
  }
  const c = createController(ctx,engine)
  const run = (name,input={},signal=life.signal)=>c.control(name,input,signal)
  return {...c,run,calls,life}
}

test('controller never starts on activation, rejects stale writes and isolates credentials from views',async t=>{
  const f = await fixture(t)
  const c = controlled(f)
  await c.initialize()
  const original = await c.run('snapshot')
  assert.equal(original.automatic,false)
  assert.equal(original.running,false)
  assert.deepEqual(c.calls,[])
  const started = await c.run('start',{revision:original.revision,automatic:false})
  assert.ok(started.running && !started.ownsGlobal)
  assert.deepEqual(await f.api.inspect(),f.before)
  await assert.rejects(c.run('takeover',{revision:original.revision}),/变化/)
  const view = await c.run('takeover',{revision:started.revision,model:'mock'})
  assert.ok(view.ownsGlobal)
  const json = JSON.stringify(view)
  for (const key of [initialKey,connection.apiKey,connection.baseUrl,'https://example.invalid']) assert.ok(!json.includes(key))
  const result = await c.run('disable',{revision:view.revision})
  assert.ok(!result.running && !result.ownsGlobal)
  assert.deepEqual(await f.api.inspect(),f.before)
  await assert.rejects(c.run('snapshot'),/停用/)
  await c.dispose()
})

test('automatic takeover requires the stored opt-in and a fresh manual start',async t=>{
  const f = await fixture(t)
  const c = controlled(f)
  await c.initialize()
  const first = await c.run('snapshot')
  await assert.rejects(c.run('start',{revision:first.revision,automatic:true}),/变化/)
  await c.run('automatic',{revision:first.revision,enabled:true})
  const next = controlled(f)
  await next.initialize()
  const standby = await next.run('snapshot')
  assert.ok(standby.automatic && !standby.running)
  const live = await next.run('start',{revision:standby.revision,automatic:true})
  assert.ok(live.ownsGlobal)
  await next.run('stop',{revision:live.revision})
  assert.deepEqual(await f.api.inspect(),f.before)
})

test('while a test runs, conflicting commands fail and a cancelled client cannot take over',async t=>{
  const f = await fixture(t)
  const entered = Promise.withResolvers(), finish = Promise.withResolvers()
  const c = controlled(f,()=>{entered.resolve();return finish.promise})
  await c.initialize()
  const {revision} = await c.run('snapshot')
  const view = await c.run('start',{revision,automatic:false})
  const req = new AbortController()
  const pending = c.run('takeover',{revision:view.revision,model:'mock'},req.signal)
  await entered.promise
  await assert.rejects(c.run('setEnabled',{revision:view.revision,enabled:true}),/另一个窗口/)
  req.abort()
  finish.resolve()
  await assert.rejects(pending,{name:'AbortError'})
  assert.deepEqual(await f.api.inspect(),f.before)
})

test('runtime consumes each internal permit once and revokes widget permits on lock even if unlocked later',async t=>{
  const f = await fixture(t)
  const handlers = new Map()
  const life = new AbortController()
  let api
  const widget = {id:'codex-settings',pluginId:'local.fdunav.codex',open:true,visible:true,locked:false}
  const ctx = {...f.ctx, plugin:{signal:life.signal,id:widget.pluginId},
    storage:{...f.ctx.storage,directory:tmpdir()},
    services:{expose:obj=>{api=obj}},
    window:{widgets:{getState:async()=>({ok:true,data:widget})}},
    events:{on(name,listener){handlers.set(name,listener);return ()=>handlers.delete(name)},emit:async()=>{}}
  }
  const dispose = await activate(ctx)
  const request = ticket=>api.control(ticket,'snapshot',{},{signal:life.signal})
  const prepare = () => {
    const ticket = crypto.randomUUID()
    handlers.get('codex.prepare')({ticket,widget:true})
    return ticket
  }
  assert.equal((await request('invalid')).ok,false)
  const ticket = prepare()
  assert.equal((await request(ticket)).ok,true)
  assert.equal((await request(ticket)).ok,false)
  const old = prepare()
  handlers.get('host:widgets.changed')({...widget,locked:true})
  handlers.get('host:widgets.changed')(widget)
  assert.equal((await request(old)).ok,false)
  assert.equal((await request(prepare())).ok,true)
  await dispose()
  assert.equal(handlers.size,0)
})

test('rejected save must not confer ownership over a later manual edit with identical fields',async t=>{
  const f = await fixture(t)
  await f.takeover()
  f.refuseNext('llm.save')
  await assert.rejects(f.save('manual','chosen'),/refused/)
  await f.userSave({model:'chosen',responseLimitMiB:16,chatPrompt:'manual',apiKey:'new-user-key'})
  const manual=await f.api.inspect()
  await f.api.restore()
  assert.equal(f.service.listProfiles().activeProfileId,manual.activeProfileId)
  assert.deepEqual(await f.api.inspect(),manual)
  assert.equal(f.key(manual.activeProfileId),'new-user-key')
})

test('rejected save cannot roll back a prompt the user later types in the original panel',async t=>{
  const f=await fixture(t)
  await f.takeover()
  f.refuseNext('llm.save')
  await assert.rejects(f.save('mine','mock'),/refused/)
  await f.userSave({chatPrompt:'mine'})
  await f.restart().restore()
  assert.equal(f.service.get().chatPrompt,'mine')
  assert.equal(f.secrets.size,0)
})

test('switching out of Codex must not spend a second test request before the prior switch is resolved',async t=>{
  const f=await fixture(t)
  const c=controlled(f)
  await c.initialize()
  const initial=await c.run('snapshot')
  const connected=await c.run('start',{revision:initial.revision,automatic:false})
  await c.run('takeover',{revision:connected.revision,model:'mock'})
  f.service.activateProfile(f.before.activeProfileId)
  const changed=await c.run('snapshot')
  const tests=()=>c.calls.filter(call=>call==='test').length
  assert.equal(tests(),1)
  await assert.rejects(c.run('takeover',{revision:changed.revision,model:'mock'}),/恢复|清理/)
  assert.equal(tests(),1)
  assert.ok(changed.recovery)
  const result=await c.run('restore',{revision:changed.revision})
  assert.equal(result.activeProfileId,f.before.activeProfileId)
  assert.equal(result.profiles.length,1)
  assert.equal(result.recovery,'')
  await c.dispose()
})

test('restoreOff returns to the original profile and keeps a previously enabled LLM off',async t=>{
  const f=await fixture(t,{enabled:true})
  const c=controlled(f)
  await c.initialize()
  const first=await c.run('snapshot')
  const running=await c.run('start',{revision:first.revision,automatic:false})
  const takeover=await c.run('takeover',{revision:running.revision,model:'mock'})
  const restored=await c.run('restoreOff',{revision:takeover.revision})
  assert.equal(restored.activeProfileId,first.activeProfileId)
  assert.equal(restored.settings.enabled,false)
  assert.equal(restored.ownsGlobal,false)
  assert.equal(restored.running,true)
  assert.equal(f.key(first.activeProfileId),initialKey)
  await assert.rejects(c.run('restoreOff',{revision:restored.revision}),/变化/)
  await c.dispose()
})

test('automatic restart uses the last confirmed model and never silently substitutes a missing one',async t=>{
  const f=await fixture(t)
  const tested=[]
  const watch=model=>tested.push(model)
  const initial=controlled(f,watch,['first','second'])
  await initial.initialize()
  const {revision}=await initial.run('snapshot')
  const connected=await initial.run('start',{revision,automatic:false})
  const selected=await initial.run('takeover',{revision:connected.revision,model:'second'})
  const saved=await initial.run('automatic',{revision:selected.revision,enabled:true})
  await initial.run('stop',{revision:saved.revision})
  await initial.dispose()
  const again=controlled(f,watch,['first','second'])
  await again.initialize()
  const standby=await again.run('snapshot')
  const live=await again.run('start',{revision:standby.revision,automatic:true})
  assert.equal(live.settings.model,'second')
  assert.deepEqual(tested,['second','second'])
  await again.run('stop',{revision:live.revision})
  await again.dispose()
  const missing=controlled(f,watch,['first'])
  await missing.initialize()
  const last=await missing.run('snapshot')
  await assert.rejects(missing.run('start',{revision:last.revision,automatic:true}),/不可用/)
  assert.deepEqual(tested,['second','second'])
  assert.deepEqual(await f.api.inspect(),f.before)
  await missing.dispose()
})

for (const change of ['rename','replace','delete']) {
  test('shared prompt cleanup survives manual profile '+change+' with the original active',async t=>{
    const f = await fixture(t)
    await f.takeover()
    await f.save('temporary')
    const temp=f.service.listProfiles().activeProfileId
    const previous=f.service.get()
    f.service.activateProfile(f.before.activeProfileId)
    if (change==='delete') f.service.removeProfile(temp)
    else await f.userSave({profileId:temp, ...(change==='rename'
      ? {...previous,profileName:'Renamed'} : {baseUrl:'https://manual.invalid/v1',model:'manual',apiKey:'other'})})
    await f.userSave({summaryPrompt:'keep this user edit'})
    const before=f.service.listProfiles()
    const key=change==='delete' ? null : f.key(temp)
    await f.restart().restore()
    assert.deepEqual(f.service.listProfiles(),before)
    assert.equal(f.service.get().chatPrompt, prompts.chatPrompt)
    assert.equal(f.service.get().toolDescriptions.remember,prompts.toolDescriptions.remember)
    assert.equal(f.service.get().summaryPrompt,'keep this user edit')
    assert.equal(f.key(f.before.activeProfileId),initialKey)
    if (key) assert.equal(f.key(temp),key)
    assert.equal(f.data.size+f.secrets.size,0)
  })
}

test('if cleanup cannot restore a deleted temporary profile’s shared prompts it preserves the backup',async t=>{
  const f=await fixture(t)
  await f.takeover()
  await f.save('temporary')
  const temp=f.service.listProfiles().activeProfileId
  f.service.activateProfile(f.before.activeProfileId)
  f.service.removeProfile(temp)
  f.refuseNext('llm.save')
  await assert.rejects(f.api.restore(),/refused/)
  assert.ok(f.data.size && f.secrets.size)
  await f.restart().restore()
  assert.equal(f.service.get().chatPrompt,prompts.chatPrompt)
  assert.equal(f.key(f.before.activeProfileId),initialKey)
})

test('cancelling test-and-save rejects a late model result before any draft is persisted',async t=>{
  const f=await fixture(t)
  const request=new AbortController()
  const c=controlled(f,model=>{ if (model==='other') request.abort() },['mock','other'])
  await c.initialize()
  const {revision}=await c.run('snapshot')
  const live=await c.run('start',{revision,automatic:false})
  const active=await c.run('takeover',{revision:live.revision,model:'mock'})
  const count=f.writes.length
  await assert.rejects(c.run('save',{revision:active.revision,model:'other',edits:{chatPrompt:'pending'}},request.signal),
    {name:'AbortError'})
  assert.equal(f.writes.length,count)
  assert.equal(f.service.get().model,'mock')
  assert.equal(f.service.get().chatPrompt,prompts.chatPrompt)
  await c.run('stop',{revision:active.revision})
  await c.dispose()
})

test('an older backend read cannot invalidate a newer revision or report the previous configuration', async t=>{
  const f = await fixture(t)
  const c = controlled(f)
  await c.initialize()
  const get = f.ctx.storage.get
  const arrived = Promise.withResolvers(), release = Promise.withResolvers()
  f.ctx.storage.get = async (...args) => {
    f.ctx.storage.get = get
    arrived.resolve()
    await release.promise
    return get(...args)
  }
  const late = c.run('snapshot')
  await arrived.promise
  await f.userSave({model:'newer'})
  const fresh = await c.run('snapshot')
  release.resolve()
  const old = await late
  assert.equal(old.settings.model, fresh.settings.model)
  assert.equal((await c.run('snapshot')).revision,fresh.revision)
  const saved = await c.run('automatic',{revision:fresh.revision,enabled:true})
  assert.equal(saved.automatic,true)
})
