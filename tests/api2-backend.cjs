const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const {once} = require('node:events')
const {mkdtempSync,rmSync,writeFileSync,mkdirSync,existsSync,unlinkSync} = require('node:fs')
const {tmpdir} = require('node:os')
const {join, resolve} = require('node:path')
const {setTimeout: delay} = require('node:timers/promises')
const host = resolve(process.env.FDUNAV_ROOT || join(__dirname, '../../FduNav-Desktop'))
const cli = join(__dirname, 'mock-cli.mjs')
const {id,widgets} = require('../plugin.json')

if (!process.versions.electron) {
  const profile = mkdtempSync(join(tmpdir(), 'fdunav-codex-v2-'))
  const env = {...process.env,FDUNAV_ROOT:host,FDUNAV_USER_DATA_DIR:profile,FDUNAV_CODEX_BIN:cli}
  for (const name of ['ELECTRON_RUN_AS_NODE','ELECTRON_RENDERER_URL','FDUNAV_CLI_PORT','FDUNAV_CLI_TOKEN',
    'OPENAI_API_KEY','CODEX_API_KEY']) delete env[name]
  try {
    for (const phase of ['prepare','recover']) {
      execFileSync(require(join(host,'node_modules/electron')), [__filename, '--user-data-dir='+profile, phase],
        {env,windowsHide:true,stdio:'inherit',timeout:95000})
    }
  } finally {
    rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200})
  }
  return
}

const {app,dialog} = require('electron')
const profile = process.env.FDUNAV_USER_DATA_DIR
assert.ok(profile?.startsWith(join(tmpdir(), 'fdunav-codex-v2-')))
assert.equal(process.env.FDUNAV_CODEX_BIN,cli)
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND, EXCLUDE 127.0.0.1')
app.on('session-created', session => session.webRequest.onBeforeRequest({urls:['https://*/*','http://*/*']},
  (_,cb) => cb({cancel:true})))
const local = globalThis.fetch
globalThis.fetch = (url, options) => {
  assert.equal(new URL(url).hostname, '127.0.0.1')
  return local(url,options)
}
dialog.showOpenDialog = async (_,options) => {
  assert.equal(options.title,'选择插件压缩包')
  return {canceled:false,filePaths:[resolve(__dirname,'../package.zip')]}
}
dialog.showErrorBox = title => {console.error(title); app.exit(1)}
async function wait(read,label) {
  for (let i=0; i<160; i++) {
    if (await read()) return
    await delay(75)
  }
  throw Error('等待超时 '+label)
}

async function run(main) {
  assert.equal(app.getPath('userData'),profile)
  const call = async (method,...args) => {
    const result = await main.webContents.executeJavaScript('window.fdunav.host.'+method+'(...'+JSON.stringify(args)+')')
    assert.equal(result.ok,true,result.error)
    return result.data
  }
  const profiles = () => call('llm.listProfiles')
  const store = async (method, key, value) => {
    const result = await main.webContents.executeJavaScript('window.fdunav.request('+JSON.stringify({
      pluginId:id,method:'storage',args:['storage',method,key,value]
    })+')')
    assert.ok(result.ok,result.error)
    return result.data
  }
  const settings = () => call('llm.get')
  const restoreCheck = async () => {
    const result = await settings()
    assert.equal(result.enabled,false)
    assert.equal(result.hasApiKey,true)
    assert.equal(result.model,'previous')
    assert.equal(result.baseUrl,'https://example.invalid/v1')
    assert.equal(result.chatPrompt,'fixture prompt')
    assert.equal((await profiles()).profiles.length,1)
  }
  async function open() {
    const created = once(app,'browser-window-created')
    await call('plugins.openWidget',id,widgets[0].id)
    const [,widget] = await created
    const wc = widget.webContents
    let frame
    await wait(()=> {
      frame = wc.mainFrame.frames.find(f=>f.url.startsWith('fdunav-plugin://'+id+'/'))
      return frame
    },'组件')
    const js = script => frame.executeJavaScript(script)
    const visible = name => js('!!document.querySelector("#'+name+':enabled") && document.getElementById("'+name+'").getClientRects().length > 0')
    const ready = async name => {
      try { await wait(()=>visible(name),name) }
      catch(error) {
        console.error(await js('["mode-notice","message","state","recovery"].map(k=>document.getElementById(k)?.textContent)'))
        throw error
      }
    }
    const click = async name => {
      await ready(name)
      await js('document.getElementById("'+name+'").click()')
    }
    await click('mode-codex')
    await ready('start')
    assert.equal(await js('document.getElementById("state").dataset.online'),'false')
    async function take(effort = 'low') {
      await click('start')
      await ready('stop-codex')
      assert.equal((await settings()).enabled,false)
      await click('start')
      await ready('chat')
      const result = await settings()
      assert.ok(result.enabled && result.hasApiKey)
      assert.match(result.baseUrl,/^http:\/\/127\.0\.0\.1:\d+\/fdunav\/[a-f0-9-]{36}\/v1$/)
      assert.equal(result.model,'gpt-6.1-terra')
      const model = await main.webContents.executeJavaScript('window.fdunav.request('+JSON.stringify({
        method:'model',pluginId:id,args:['complete',{requestId:'offline-test',messages:[{role:'user',content:'hello'}]}]
      })+')')
      assert.deepEqual(model,{ok:true,data:'OK'})
      assert.equal(await js('document.getElementById("llm-effort").value'),effort)
    }
    return {take,js,click,ready,widget}
  }

  async function capture(view, name) {
    const path = process.env.FDUNAV_TEST_OUTPUT
    if (!path) return
    mkdirSync(path,{recursive:true})
    await delay(200)
    const img = await view.widget.webContents.capturePage(undefined,{stayHidden:true})
    assert.ok(!img.isEmpty())
    writeFileSync(join(path,name+'.png'),img.toPNG())
  }

  if (process.argv.includes('prepare')) {
    assert.equal((await call('plugins.get')).installed.length,0)
    assert.equal((await profiles()).activeProfileId,null)
    const [installed] = (await call('plugins.installFromArchive')).installed
    assert.equal(installed.manifest.apiVersion,2)
    assert.equal(installed.manifest.main,'backend.mjs')
    assert.equal(installed.manifest.nativeHelper,undefined)
    const [enabled] = (await call('plugins.setEnabled',id,true)).installed
    assert.ok(enabled.enabled && !enabled.error, enabled.error)
    const foreign = await main.webContents.executeJavaScript('window.fdunav.request('+JSON.stringify({
      method:'call',pluginId:id,args:[id,'control',['ticket','snapshot',{}],'foreign']
    })+')')
    assert.equal(foreign.ok,false)
    const view = await open()
    await capture(view,'codex-standby')
    await view.click('start')
    await view.ready('stop-codex')
    await view.click('takeover')
    await wait(()=>view.js('document.getElementById("takeover").getAttribute("aria-checked")==="true"'),'启动偏好')
    assert.equal((await profiles()).activeProfileId,null)
    await view.click('takeover')
    await view.ready('start')
    writeFileSync(join(profile,'hold-test'),'wait')
    await view.click('start')
    await wait(()=>existsSync(join(profile,'test-started')),'模拟请求')
    await view.click('cancel-request')
    unlinkSync(join(profile,'hold-test'))
    await view.ready('start')
    await wait(()=>view.js('!document.querySelector("#mode-notice[role=alert]:not([hidden])")'),'等待取消完成')
    assert.equal((await profiles()).activeProfileId,null)
    assert.equal((await settings()).enabled,false)
    assert.equal(await store('get','codex.switch.v2'),null)
    await view.click('stop-codex')
    await view.ready('start')
    console.log('PASS changing automatic while connected never changes the current profile, cancelling a pending test writes nothing')
    await view.take('high')
    await capture(view,'codex-active')
    await view.js('(()=>{const e=document.getElementById("llm-effort"); e.value="low";e.dispatchEvent(new Event("change",{bubbles:true}))})()')
    await view.ready('stop-codex')
    await view.click('stop-codex')
    await view.ready('start')
    const empty = await settings()
    assert.ok(!empty.enabled && !empty.hasApiKey)
    assert.equal(empty.baseUrl,'http://127.0.0.1:0/v1')
    console.log('PASS first profile disconnected and temporary key cleared')
    await call('llm.save',{...empty,profileName:'Previous',baseUrl:'https://example.invalid/v1',
      model:'previous',apiKey:'fixture-key',clearApiKey:false,chatPrompt:'fixture prompt'})
    await view.click('refresh')
    await view.ready('start')
    await view.take()
    await view.click('stop-codex')
    await view.ready('start')
    await restoreCheck()
    console.log('PASS standby, test, global model, explicit stop, original profile restored')
    const primary = (await profiles()).activeProfileId
    await view.take()
    await call('llm.activateProfile',primary)
    await view.click('refresh')
    await view.ready('retry-restore')
    await wait(()=>view.js('document.querySelector("#start").disabled'),'暂停二次接管')
    await view.click('retry-restore')
    await view.ready('start')
    assert.equal((await profiles()).profiles.length,1)
    assert.equal((await profiles()).activeProfileId,primary)
    assert.equal((await settings()).enabled,true)
    await view.click('stop-codex')
    await view.ready('start')
    await view.click('mode-off')
    await view.click('disable-llm')
    await view.click('mode-codex')
    await view.ready('start')
    await restoreCheck()
    console.log('PASS manual profile switch offers cleanup and prevents an unintended second model test')
    await view.take()
    await call('plugins.setEnabled',id,false)
    assert.equal((await settings()).enabled,true)
    const [again] = (await call('plugins.setEnabled',id,true)).installed
    assert.ok(!again.error,again.error)
    await restoreCheck()
    assert.equal(await store('get','codex.switch.v2'),null)
    console.log('PASS native manager disable leaves switch, re-enable restores without starting CLI')
    const next = await open()
    await next.take()
    await next.js('(()=>{const t=document.querySelector("#llm-chatPrompt-body textarea");if(!t)throw Error("chat prompt");t.value="session prompt"; t.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await next.click('save')
    await wait(async()=> (await settings()).chatPrompt==='session prompt','提示词')
    console.log('PASS forced termination with live takeover and modified prompt')
    app.exit(0)
    return
  }
  await restoreCheck()
  assert.equal(await store('get','codex.switch.v2'),null)
  console.log('PASS cold restart restored the original profile, key presence, prompt and switch')
  const view = await open()
  await view.take()
  await view.click('disable-plugin')
  await view.click('confirm-action')
  await wait(async()=>!(await call('plugins.get')).installed[0].enabled,'停用')
  await restoreCheck()
  console.log('PASS in-plugin disable restores before deactivation')
  app.quit()
}

app.on('browser-window-created',(_,win)=>{
  win.setOpacity(0)
  win.setSkipTaskbar(true)
  win.show=()=>win.showInactive()
  win.focus=()=>{}
  win.webContents.setBackgroundThrottling(false)
})
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',()=>{
  run(win).catch(err=>{console.error(err);app.exit(1)})
}))
require(join(host,'out/main/index.js'))
