const {contextBridge,ipcRenderer}=require('electron')
const call=name=>(...args)=>ipcRenderer.invoke('test-service',name,args)
const noop=()=>()=>{}
const isWidget=process.argv.includes('--fdunav-plugin-widget')
const services={
  plugins:{onOpenManager:noop,onNavigateMain:noop,get:call('getPlugins')},
  llm:{get:call('get'),models:call('models'),test:call('test'),save:call('save'),setEnabled:call('setEnabled')},
  memory:{get:async()=>({ok:true,data:{items:[],enabled:false,username:''}})},
  chat:{usage:async()=>({ok:false,error:'离线环境'})}
}
contextBridge.exposeInMainWorld('fdunavServices',isWidget ? {llm:services.llm} : services)
if(isWidget)contextBridge.exposeInMainWorld('pluginWidgets',{
  widget:true,context:call('context'),invoke:call('widgets'),
  onChanged(callback){
    const listener=(_,value)=>callback(value)
    ipcRenderer.on('widget-changed',listener)
    return ()=>ipcRenderer.removeListener('widget-changed',listener)
  }
})
contextBridge.exposeInMainWorld('pluginStorage',{get:call('storage'),set:call('set')})
const report=msg=>ipcRenderer.send('event',msg)
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms))
window.addEventListener('message',async e=>{
  if(e.origin!=='fdunav-plugin://local.fdunav.codex'||typeof e.data!=='string'||!e.data.startsWith('test:'))return
  const msg=e.data.slice(5)
  report(msg)
  if (msg!=='give-back')return
  if(document.querySelector('.app-rail [aria-label*="Codex"]'))return report('ERROR unexpected sidebar')
  for(let i=0;i<40;i++){
    await sleep(100)
    const titles=[...document.querySelectorAll('#settings-panel-llm h3')].map(n=>n.textContent)
    if(['网页搜索','用量','记忆'].every(t=>titles.includes(t))){
      report('Native LLM panel present, search, usage, memory present, sidebar absent')
      report('simulate-codex')
      document.getElementById('settings-tab-general').click()
      await sleep(200)
      document.getElementById('settings-tab-llm').click()
      return
    }
  }
  report('ERROR no native settings or incomplete sections')
})
