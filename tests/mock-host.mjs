// Process-level fixture for fdunav <domain> <operation> [--stdin]. Local connections only.
import { readFileSync, writeFileSync, readdirSync, appendFileSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import assert from 'node:assert/strict'
import assets from '../files.json' with {type:'json'}
const id = 'local.fdunav.codex'
const [domain, action, option] = process.argv.slice(2)
const root = process.env.FIXTURE_HOME
assert.ok(root && isAbsolute(root))
const read = (key, fallback) => {
  try { return JSON.parse(readFileSync(join(root,key),'utf8')) }
  catch (e) { if (e.code !== 'ENOENT') throw e; return fallback }
}
const save = (key,value) => writeFileSync(join(root,key),JSON.stringify(value))
const input = option === '--stdin' ? JSON.parse(readFileSync(0,'utf8')) : undefined
const state = read('state.json', {safeMode:false,installed:[]})
let settings = read('settings.json', { enabled:false, baseUrl:'', model:'', hasApiKey:false,
    chatPrompt:'保留', connectionTestPrompt:'测试', responseLimitMiB:64 })
const op = domain + ' ' + action
appendFileSync(join(root, 'calls.txt'),op+'\n')
let data=null
switch (op) {
  case 'plugins get': data=state; break
  case 'plugins install-directory': {
    assert.ok(isAbsolute(input))
    const flat = readdirSync(input, {recursive:true,withFileTypes:true}).filter(x=>x.isFile())
    const manifest=JSON.parse(readFileSync(join(input,'plugin.json'), 'utf8'))
    assert.equal(flat.length, assets.page.length + 1)
    for (const path of [...assets.page,manifest.nativeHelper.entry]) assert.ok(readFileSync(join(input,path)).length)
    assert.deepEqual(manifest.permissions,['llm','widgets'])
    assert.equal(manifest.widgets[0].id,'codex-settings')
    assert.equal(manifest.id,id)
    state.installed=[{manifest,enabled:state.installed[0]?.enabled ?? false}]
    save('state.json',state)
    data=state
    break
  }
  case 'plugins set-enabled':
    assert.deepEqual(input,{id,enabled:true})
    state.installed[0].enabled=true
    save('state.json',state)
    data=state
    break
  case 'plugins storage-get':
  case 'plugins storage-set':
    assert.ok(state.installed[0].enabled)
    assert.equal(input.id,id)
    assert.ok(['desktop-v1','folder-request-v1'].includes(input.key))
    if (action==='storage-get') data=read(input.key,null)
    else save(input.key,input.value)
    break
  case 'llm get': data=settings; break
  case 'llm set-enabled':
    assert.equal(typeof input,'boolean')
    settings.enabled=input
    data=settings
    save('settings.json',settings)
    break
  case 'llm models':
  case 'llm test':
  case 'llm save': {
    assert.equal(settings.enabled,true)
    assert.equal(input.apiKey,'')
    assert.equal(input.clearApiKey,true)
    assert.equal(input.model,'gpt-6.1-terra')
    assert.equal(new URL(input.baseUrl).origin,'http://127.0.0.1:'+process.env.FDUNAV_CODEX_PORT)
    if(action==='save') {
      assert.equal(input.chatPrompt,'保留')
      assert.equal(input.connectionTestPrompt,'测试')
      settings={...input,enabled:true,hasApiKey:false}
      save('settings.json',settings)
      data=settings
    } else if (action==='models') {
      data=(await (await fetch(input.baseUrl+'/models')).json()).data.map(item=>item.id)
    } else {
      assert.equal(input.connectionTestPrompt,'Reply with only OK.')
      const body=JSON.stringify({messages:[{role:'user',content:input.connectionTestPrompt}],model:input.model})
      const res=await fetch(input.baseUrl+'/chat/completions',{method:'POST',body,headers:{'Content-Type':'application/json'}})
      assert.equal((await res.json()).choices[0].message.content,'OK')
      data={elapsedMs:200}
    }
    break
  }
  default: throw Error('unexpected '+op)
}
console.log(JSON.stringify({ok:true,data}))
