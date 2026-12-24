// Isolated automated integration test. Load the compiled, unmodified FduNav renderer with test services.
const {app, BrowserWindow, protocol, ipcMain, session} = require('electron')
const {readFileSync,writeFileSync,mkdtempSync} = require('node:fs')
const {join} = require('node:path')
const workspace = process.env.FDUNAV_ROOT
if (!workspace || !require('node:path').isAbsolute(workspace)) throw Error('Set FDUNAV_ROOT to the built FduNav checkout')
const pkg = join(__dirname,'..')
const manifest = require(join(pkg,'plugin.json'))
const assets = require(join(pkg,'files.json'))
const standalone = process.argv.includes('--widget')
const dir = mkdtempSync(join(require('node:os').tmpdir(),'fdunav-llm-test-'))
const evidence = process.env.FDUNAV_TEST_OUTPUT
const log = msg => {
  console.log(msg)
  if (evidence) require('node:fs').appendFileSync(join(evidence,'renderer.log'),msg+'\n')
}
log('Electron '+process.versions.electron+' / Codex connector '+manifest.version)
app.setPath('userData',dir)
app.setPath('sessionData',dir)
protocol.registerSchemesAsPrivileged([{scheme:'fdunav-plugin',privileges:{secure:true,standard:true,supportFetchAPI:true,corsEnabled:true,stream:true}}])
app.whenReady().then(async()=>{
  const origin='fdunav-plugin://'+manifest.id
  const csp="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors file:"
  const types={html:'text/html',mjs:'text/javascript',css:'text/css',json:'application/json',svg:'image/svg+xml'}
  let mounted=0
  protocol.handle('fdunav-plugin',request=>{
    const path=request.url.slice(origin.length+1)
    if (!request.url.startsWith(origin+'/') || !assets.page.includes(path)) return new Response(null,{status:404})
    let source=readFileSync(join(pkg,path))
    if (path==='page.mjs') {
      ++mounted
      const scenario=standalone ? exerciseWidget : exercise
      source=Buffer.concat([source, Buffer.from('\n;('+scenario.toString()+')('+mounted+')\n')])
    }
    return new Response(source,{headers:{'Content-Type':types[path.split('.').pop()]+'; charset=utf-8','Content-Security-Policy':csp,'Cache-Control':'no-store'}})
  })
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>cb({cancel:true}))
  const widget=manifest.widgets[0]
  const state={pluginId:manifest.id,id:widget.id,title:widget.title,open:true,visible:false,
    locked:false,alwaysOnTop:false,bounds:{x:0,y:0,width:widget.width,height:widget.height}}
  const win=new BrowserWindow({show:false,width:standalone?widget.width:1200,height:standalone?widget.height:890,webPreferences:{
    additionalArguments:standalone?['--fdunav-plugin-widget']:[],
    preload:join(__dirname,'renderer-services.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false,offscreen:true
  }})
  const count = {models:0,health:0,save:0,toggles:[],drag:0,openSettings:0,close:0}
  const fakePair={address:'http://127.0.0.1:46899/'+'f'.repeat(32)+'/v1',protocol:1,transport:'codex',capabilities:{workspace:true},workspace:{},session:'faf47c87-63f7-40fd-920a-f63bb6870237',models:['codex-default','gpt-6.1-terra']}
  const stored={...require(join(pkg,'native','host.json')).defaults,enabled:true,hasApiKey:true,baseUrl:'https://example.invalid/v1',model:'my-api-model'}
  const storage={'desktop-v1':fakePair}
  const panelWrites=[]
  let gui='running',reachable=true
  ipcMain.handle('test-service',async (ev,name,args)=>{
    if (ev.sender !== win.webContents || ev.senderFrame!==ev.sender.mainFrame) throw Error('scope')
    const ok = data=>({ok:true,data})
    if(standalone && name==='context')return ok({manifest,widget,state})
    if(standalone && name==='widgets'){
      const [owner,op,input]=args
      if(owner!==manifest.id)throw Error('Unexpected widget owner')
      if(op==='getState' && input.id===widget.id)return ok(state)
      if(!state.visible || state.locked)throw Error('inactive widget')
      if(op==='setDragRegions' && input[0]?.width>0 && input[0]?.height>0) count.drag++
      else if(op==='navigate' && input.route==='settings.llm') count.openSettings++
      else if(op==='close' && input.id===widget.id) count.close++
      else throw Error('Unexpected widget action '+op)
      return ok(null)
    }
    if(name==='getPlugins') return ok({safeMode:false,installed:[{manifest,enabled:true}],issues:[],navigateMain:{route:'settings.llm',pluginId:manifest.id}})
    if(name==='get') return ok(stored)
    if(name==='storage') return ok(storage[args[1]] ?? null)
    if(name==='set' && !standalone && args[0]===manifest.id && args[1]==='settings-panel-v1' &&
      Object.keys(args[2] ?? {}).sort().join(',')==='active,selected'){
      const {selected,active}=args[2]
      panelWrites.push(selected+'/'+active)
      storage[args[1]]=args[2]
      return ok(null)
    }
    if(name==='set' && args[1]==='codex-control-v1'){storage[args[1]]=args[2];return ok(null)}
    if(name==='setEnabled' && stored.hasApiKey && typeof args[0]==='boolean'){
      count.toggles.push(args[0])
      stored.enabled=args[0]
      return ok(stored)
    }
    if(name==='models'){
      if(args[0].baseUrl===fakePair.address+'/health'){
        count.health++
        if(!reachable) return {ok:false,error:'无法连接模型服务。'}
        return ok(['fdunav-health-v1','desktop-'+gui,'cli-ready','session-'+fakePair.session,...fakePair.models.map(x=>'model-'+x)])
      }
      ++count.models
      return ok(stored.hasApiKey?[stored.model]:fakePair.models)
    }
    ++count.save
    throw new Error('Unexpected call')
  })
  let sequence=Promise.resolve()
  ipcMain.on('event',(_,msg)=>{
    log(msg)
    sequence=sequence.then(async()=>{
      if(msg==='desktop-off') gui='offline'
      if(msg==='api-tested' && (count.health || count.models || count.save || !stored.hasApiKey ||
        stored.model!=='my-api-model' || !stored.enabled || String(count.toggles)!=='false,true' ||
        panelWrites.join(',')!=='off/api,off/off,api/off,api/api')){
        log('Unexpected API mode side effects: '+JSON.stringify({...count,panelWrites}));app.exit(1);return
      }
      if(msg==='simulate-codex') Object.assign(stored,{hasApiKey:false,baseUrl:fakePair.address,model:fakePair.models[1]})
      if(msg==='bridge-off') reachable=false
      if(msg==='recover'){gui='running';reachable=true}
      if(standalone && ['show','lock','unlock','hide'].includes(msg)){
        state.visible=msg!=='hide'
        state.locked=msg==='lock'
        win.webContents.send('widget-changed',state)
      }
      if(evidence && /^capture-(settings|offline|api|off|widget)$/.test(msg)) {
        win.webContents.invalidate()
        await new Promise(resolve=>setTimeout(resolve,250))
        const img=await win.webContents.capturePage()
        writeFileSync(join(evidence,msg+'.png'),img.toPNG())
      }
      if(msg.startsWith('ERROR')) app.exit(1)
      if(msg==='success') {
        log(JSON.stringify(count))
        const valid=!standalone || (count.drag>0 && count.openSettings===1 && count.close===1 &&
          !count.toggles.length && !count.save && !count.models && !count.health)
        app.exit(valid && count.save===0?0:1)
      }
    })
  })
  win.webContents.on('console-message',event=>{
    if(event.level==='error') log('Renderer error '+String(event.message).slice(0,160))
  })
  setTimeout(()=>{log('timeout');app.exit(2)},46000)
  await win.loadFile(join(workspace,'out','renderer','index.html'),standalone?{hash:'plugin-widget'}:{})
}).catch(e=>{log(e.stack);app.exit(1)})

async function exerciseWidget(){
  const send=name=>window.parent.postMessage('test:'+name,'*')
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const el=name=>document.getElementById(name)
  const main=document.querySelector('main')
  async function until(ok,label) {
    for(let i=0;i<90;i++){if(ok())return;await wait(50)}
    throw Error(label)
  }
  try {
    await until(()=>!el('widget-titlebar').hidden && main.inert,'hidden widget initialized')
    send('show')
    await until(()=>!main.inert && !el('panel-api').hidden && !el('settings').disabled,'widget visible')
    if(!navigator.locks || !el('widget-drag').offsetWidth || el('effective').dataset.mode!=='api')throw Error('context')
    await wait(250)
    send('capture-widget')
    await wait(500)
    send('lock')
    await until(()=>main.inert,'locked')
    send('unlock')
    await until(()=>!main.inert,'unlocked')
    send('hide')
    await until(()=>main.inert,'hidden')
    send('show')
    await until(()=>!main.inert && !el('settings').disabled,'reopened')
    el('settings').click()
    await wait(350)
    el('widget-close').click()
    await wait(350)
    send('success')
  } catch(e) { send('ERROR '+e.message) }
}

async function exercise(mount){
  const el = id => document.getElementById(id)
  const sleep=ms=>new Promise(ok=>setTimeout(ok,ms))
  const send=name=>window.parent.postMessage('test:'+name,'*')
  async function waitFor(text,ms=8000) {
    const now=Date.now()
    while(!el('state').textContent.includes(text) && Date.now()-now<ms) await sleep(80)
    if(!el('state').textContent.includes(text)) throw Error('expected '+text+', got '+el('state').textContent)
    send(text+' '+(Date.now()-now)+'ms')
    await sleep(400)
  }
  async function mode(preview,actual) {
    const now=Date.now()
    while(Date.now()-now<3500) {
      if(el('effective')?.dataset.mode===actual && el('mode-'+preview)?.getAttribute('aria-pressed')==='true' &&
         ['api','codex','off'].every(id=>el('panel-'+id)?.hidden===(preview!==id))) return
      await sleep(60)
    }
    throw Error('mode '+preview+' / '+actual+' not reflected in the settings panel')
  }
  try{
    if(mount===1){
      await mode('api','api')
      await sleep(400)
      send('capture-api')
      await sleep(550)
      el('mode-off').click()
      await mode('off','api')
      el('disable-llm').click()
      await mode('off','off')
      send('capture-off')
      await sleep(600)
      el('mode-api').click()
      await mode('api','off')
      el('restore-api').click()
      await mode('api','api')
      await sleep(3500)
      send('api-tested')
      send('give-back')
      el('configure-api').click()
      return
    }
    await mode('codex','codex')
    await waitFor('已连接')
    if(!el('mark').naturalWidth || el('mark').alt!=='ChatGPT') throw Error('mark')
    if(el('start').textContent!=='已启动'||!el('start').disabled) throw Error('already started')
    if(mount>2){send('success');return}
    send('capture-settings')
    await sleep(520)
    send('desktop-off')
    await waitFor('桌面端已退出')
    send('capture-offline')
    await sleep(520)
    send('bridge-off')
    await waitFor('连接已断开',9000)
    if(el('start').disabled||!el('chat').disabled) throw Error('disconnect actions')
    send('recover')
    el('refresh').click()
    await waitFor('已连接')
    send('give-back')
    el('settings').click()
  }catch(e){send('ERROR '+e.message)}
}
