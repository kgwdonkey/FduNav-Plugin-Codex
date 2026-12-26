import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createProfile, provider } from '../profile.mjs'
import { mergeEdits } from '../profiles.mjs'
import { sectionsFor } from '../form.mjs'
import { createModelClient } from '../integrations/llm.mjs'
import { parseChat, toolCall } from '../bridge/protocol.mjs'

test('a provider catalog keeps named models, labels and the synthetic automatic choice separate',()=>{
  const alternative = createProfile({name:'Example',transport:'example',automaticModel:'example-auto',
    preferredModel:'sample-v3',labels:{'sample-v3':'Sample 3'}})
  const ids = ['example-auto','model-b','sample-v3','model-b','--unsafe',null]
  assert.deepEqual(alternative.choices(ids),['model-b','sample-v3'])
  assert.equal(alternative.label(alternative.preferredModel),'Sample 3')
  assert.equal(alternative.label('model-b'),'model-b')
  assert.ok(alternative.recognize(ids))
  assert.equal(provider.recognize(ids),false)
  assert.throws(()=>createProfile({...alternative,preferredModel:alternative.automaticModel}))
  assert.throws(()=>createProfile({...alternative,transport:'../external'}))
})

test('discover additional prompts and tools, merge isolated edits and reject unknown fields',()=>{
  const old={chatPrompt:'old', labPrompt:'future', responseLimitMiB:32, toolDescriptions:{today:'today',newTool:'new'}}
  const groups=sectionsFor(old)
  assert.ok(groups.some(x=>x.key==='labPrompt'))
  assert.deepEqual(groups.find(x=>x.group==='tools').fields.map(f=>f.key),['today','newTool'])
  const latest={...old,chatPrompt:'new chat',toolDescriptions:{...old.toolDescriptions,today:'changed'},newSetting:42}
  const merged=mergeEdits(latest,{responseLimitMiB:16,labPrompt:' next ',toolDescriptions:{newTool:' edited '}})
  assert.equal(merged.chatPrompt,'new chat')
  assert.equal(merged.newSetting,42)
  assert.equal(merged.toolDescriptions.today,'changed')
  assert.equal(merged.toolDescriptions.newTool,'edited')
  assert.equal(merged.responseLimitMiB,16)
  assert.equal(latest.toolDescriptions.newTool,'new')
  assert.equal(latest.labPrompt,'future')
  assert.throws(()=>mergeEdits(latest,{missingPrompt:'unknown'}))
  assert.throws(()=>mergeEdits(latest,{toolDescriptions:{unknown:'unknown'}}))
})

test('model edits cannot select another profile, redirect requests, inject credentials or change global state',()=>{
  const original = {enabled:true,baseUrl:'https://example.invalid',hasApiKey:true,model:'active',
    responseLimitMiB:32,extraPrompt:'future',dailyInstructions:'daily',toolDescriptions:{today:'test'}}
  for (const field of ['baseUrl','apiKey','encryptedApiKey','clearApiKey','model','enabled','profileId','profileName']) {
    assert.throws(()=>mergeEdits(original,{[field]:'fixture'}))
  }
  assert.throws(()=>mergeEdits(original,{responseLimitMiB:0.5}))
  assert.throws(()=>mergeEdits(original,{toolDescriptions:{today:[]}}))
})

test('only the tools on this request are eligible, including unknown future tool names',()=>{
  const spec = {type:'function',function:{name:'extra_plugin_search',description:'find',parameters:{type:'object'}}}
  const req=parseChat({model:provider.preferredModel,tools:[spec],messages:[{role:'user',content:'test'}]})
  const call={tool:req.dynamicTools[0].name,arguments:{query:'test'}}
  assert.equal(toolCall(call,req.dynamicTools).function.name,spec.function.name)
  assert.throws(()=>toolCall(call,[]))
})

test('consumer helper handles cancellation and does not need global settings access',async()=>{
  const controller = new AbortController()
  let cancelPending
  const api={ status:async()=>true, complete:async()=> 'ready', stream:async (req,emit)=>{
    emit('one')
    await new Promise(resolve=> {cancelPending=resolve;controller.abort()})
    emit('two')
    return 'done'
  }, cancel:async id=>{assert.equal(id,'consumer');cancelPending()} }
  const client = createModelClient({llm:api})
  const seen=[]
  await assert.rejects(client.generate([{role:'user',content:'foo'}], {
    signal:controller.signal, onDelta:chunk=>seen.push(chunk), requestId:'consumer'
  }),{name:'AbortError'})
  assert.deepEqual(seen,['one'])
  assert.equal(await client.generate([{role:'user',content:'foo'}]),'ready')
  assert.throws(()=>createModelClient({}),/llmGenerate/)
})

test('API 2 model results are unwrapped and failed or disabled services never start generation',async()=>{
  let status = {ok:true,data:false}
  let requests = 0
  const sdk = {model:{
    status: async () => status,
    complete: async () => { requests++; return {ok:false,error:'模拟生成失败'} },
    stream: async (input,emit) => { requests++; emit('ok'); return {ok:true,data:'ok'} }
  }}
  const model = createModelClient(sdk)
  const messages = [{role:'user',content:'test'}]
  assert.equal(await model.status(),false)
  await assert.rejects(model.generate(messages),/已关闭/)
  status = {ok:false,error:'模拟无权限'}
  await assert.rejects(model.generate(messages),/无权限/)
  assert.equal(requests,0)
  status = {ok:true,data:true}
  await assert.rejects(model.generate(messages),/模拟生成失败/)
  let text = ''
  assert.equal(await model.generate(messages,{onDelta:part=>text+=part}),'ok')
  assert.equal(text,'ok')
  assert.equal(requests,2)
})

test('model clients sharing a context reject duplicate request IDs until completion',async()=>{
  const pending=Promise.withResolvers()
  const sdk={model:{status:async()=>({ok:true,data:true}),complete:()=>pending.promise}}
  const first=createModelClient(sdk),second=createModelClient(sdk)
  const options={requestId:'shared'}
  const messages=[{role:'user',content:'test'}]
  const work=first.generate(messages,options)
  await assert.rejects(second.generate(messages,options),/重复/)
  pending.resolve({ok:true,data:'done'})
  assert.equal(await work,'done')
  assert.equal(await second.generate(messages,options),'done')
  await assert.rejects(second.generate(messages,{requestId:'bad id'}),/无效/)
})
