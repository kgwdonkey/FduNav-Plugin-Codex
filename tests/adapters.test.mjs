import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createProfile, provider } from '../profile.mjs'
import { mergeEdits, activate } from '../fdunav.mjs'
import { sectionsFor } from '../form.mjs'
import { startProvider } from '../bridge/providers.mjs'
import { compatibleUpgrade } from '../bridge/desktop.mjs'
import { createModelClient } from '../integrations/llm.mjs'
import { parseChat, toolCall } from '../bridge/protocol.mjs'
const address = 'http://127.0.0.1:32911/' + 'a'.repeat(32) + '/v1'
const alternative = createProfile({name:'Example', transport:'example', automaticModel:'example-auto',
  preferredModel:'sample-v3', labels:{'sample-v3':'Sample 3'}, capabilities:{workspace:false}})

test('injected provider changes catalog, preferred model and actions without changing the host adapter', async () => {
  const models = ['example-auto','model-b','sample-v3']
  const api = { models: async()=>models, chat: async()=>({text:'ok'}) }
  const registry = new Map([['example', async()=>({api,models})]])
  await assert.rejects(startProvider(alternative,{}), /尚未安装/)
  const result = await startProvider(alternative,{},registry)
  const ids = await result.api.models()
  assert.deepEqual(alternative.choices(ids),['model-b','sample-v3'])
  assert.equal(alternative.label(alternative.initial(ids,{},address)), 'Sample 3')
  assert.equal(alternative.initial(ids,{baseUrl:address,model:'model-b'},address),'model-b')
  const pair = { address, session:'abc', models, protocol:1, transport:'example', capabilities:{workspace:true} }
  assert.equal(alternative.parsePair(pair).workspace,null)
  assert.equal(provider.parsePair(pair),null)
  assert.equal(alternative.parsePair({...pair,protocol:99}),null)
  let old={model:'',baseUrl:'',enabled:true,hasApiKey:false}
  const client={ async llm(name,data) {
    if(name==='get') return old
    if(name==='test') return {elapsedMs:1}
    if(name==='models') return ids
    if(name==='save') return {...old,...data}
    throw Error('unexpected '+name)
  }}
  assert.equal((await activate(client,old,address,'sample-v3',false,undefined,{},alternative)).model,'sample-v3')
})

test('discover additional prompts and tools, merge isolated edits and reject conflicting saves',()=>{
  const old={chatPrompt:'old', labPrompt:'future', responseLimitMiB:32, toolDescriptions:{today:'today',newTool:'new'}}
  const groups=sectionsFor(old)
  assert.ok(groups.some(x=>x.key==='labPrompt'))
  assert.deepEqual(groups.find(x=>x.group==='tools').fields.map(f=>f.key),['today','newTool'])
  const latest={...old,chatPrompt:'new chat',toolDescriptions:{...old.toolDescriptions,today:'changed'},newSetting:42}
  const merged=mergeEdits(latest,old,{responseLimitMiB:16,labPrompt:'next',toolDescriptions:{newTool:'edited'}})
  assert.equal(merged.chatPrompt,'new chat')
  assert.equal(merged.newSetting,42)
  assert.equal(merged.toolDescriptions.today,'changed')
  assert.equal(merged.toolDescriptions.newTool,'edited')
  assert.equal(merged.responseLimitMiB,16)
  assert.throws(()=>mergeEdits(latest,old,{chatPrompt:'collision'}),/变化/)
  assert.throws(()=>mergeEdits(latest,old,{toolDescriptions:{today:'collision'}}),/变化/)
  assert.throws(()=>mergeEdits(latest,old,{apiKey:'injected'}))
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

test('compatible upgrades do not pin known previous versions',()=>{
  assert.ok(compatibleUpgrade('1.0.0','1.2.0'))
  assert.ok(compatibleUpgrade('1.1.7','1.2.0'))
  assert.ok(compatibleUpgrade('1.3.9','1.10.0'))
  for (const release of ['1.10.0','1.2.1','2.0.0','1.2.0-beta','bad']) {
    assert.equal(compatibleUpgrade(release,'1.2.0'),false)
  }
})
