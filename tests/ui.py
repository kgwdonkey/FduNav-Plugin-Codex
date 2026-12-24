"""Offline UI check using Playwright and chromium. No live provider or network."""
from pathlib import Path
import json, os, subprocess
from shutil import which
from tempfile import gettempdir
from zipfile import ZipFile
from playwright.sync_api import sync_playwright, expect

plugin = Path(__file__).resolve().parents[1]
address = 'http://127.0.0.1:46357/' + 'b' * 32 + '/v1'
app = """<!doctype html><meta charset="utf-8">
<style>*{margin:0;border:none}iframe{display:block;width:100vw;height:100vh}</style>
<iframe sandbox="allow-scripts allow-same-origin" src="https://local.fdunav.codex/index.html"></iframe>
<script>
const iframe = document.querySelector('iframe')
let settings = {...window.seed,enabled:false, hasApiKey:true, baseUrl:'https://example.invalid', model:'legacy',
  chatPrompt:'保留提示词', connectionTestPrompt:'保留测试词', responseLimitMiB:16}
const pair = {address:'http://127.0.0.1:46357/'+'b'.repeat(32)+'/v1', session:crypto.randomUUID(),
  protocol:1,transport:'codex',managedByHelper:true,capabilities:{workspace:true},
  models:['codex-default','gpt-6.1-terra','other-model'], workspace:{name:'',missing:false}}
const store = {}
window.calls = []
window.launches = []
window.desktop = 'running'
window.cli = 'ready'
window.failed = []
window.route = ''
window.widgetEvents = []
window.hostEvents = []
window.pings = []
window.wakeResult = {ok:true,status:'started'}
window.acknowledge = nonce => {store['launcher-alive-v1']={status:'ready',version:window.version,nonce}}
window.widgetState = {id:'codex-settings',pluginId:'local.fdunav.codex',locked:false,visible:false}
function attach(target,widget=false) {
  const channel = new MessageChannel()
  window.canSwitch = 'onclose' in channel.port1
  if (widget) window.setWidget = flags => {
    Object.assign(widgetState,flags)
    channel.port1.postMessage({type:'signal',name:'state',value:{widget:widgetState}})
  }
  channel.port1.addEventListener('close',()=>{if(!widget) window.native=true})
  channel.port1.onmessage = ({data:r}) => {
    if(r.type !== 'request') return
    const [method, args] = r.args
    let value
    if (r.method==='nativeHelper' || r.method==='settings') {
      if (!window.useNative) throw Error('unavailable host capability')
      hostEvents.push({method:r.method,args:r.args,time:Date.now()})
      if (r.method==='nativeHelper') {
        if (r.args.length!==1) throw Error('unexpected native parameters')
        if (method==='status') value={ok:true,status:window.binding||'unbound',bundled:!!window.bundled}
        else if (method==='wake') value=wakeResult
        else throw Error('unsupported helper action')
      } else if (!widget && method==='showOriginal' && r.args.length===1) window.native=true
      else if (widget && method==='open' && args==='settings.llm') window.route=args
      else throw Error('invalid settings action')
    }
    else if (r.method==='helperLlm') {
      if (!window.scoped) throw Error('unexpected helper LLM request')
      if (method==='activate') {
        if(args.baseUrl!==pair.address || args.model!=='gpt-6.1-terra' || Object.keys(args).length!==2) throw Error('unexpected target')
        if (window.failSwitch) {
          channel.port1.postMessage({type:'result',id:r.id,ok:false,value:'模拟测试失败'})
          return
        }
        window.previous=settings
        settings={...settings,...args,enabled:true,hasApiKey:false}
      } else if (method==='restore') {
        if(window.previous) settings=window.previous
        window.previous=null
      } else if (method!=='status') throw Error('unexpected helper LLM action')
      value=!!window.previous
    }
    else if (r.method==='widgets') {
      if (!widget) throw Error('unexpected widget action')
      widgetEvents.push({method,args})
      if (method==='getState') value=widgetState
      else if (method==='navigate') window.route=args.route
      else if (method==='close') window.widgetClosed=args.id
      else if (method!=='setDragRegions') throw Error('unexpected widget method')
    }
    else if (r.method==='navigate') window.route = method
    else if (r.method==='storage') {
      if (method==='get') {
        value=store[args] ?? null
        if (args==='takeover-v1' && window.delayedPreferences) {
          delayedPreferences.push(()=>channel.port1.postMessage({type:'result',id:r.id,ok:true,value}))
          return
        }
      }
      else if (method==='set') {
        store[args.key]=args.value
        if(args.key==='launcher-probe-v1') {
          if (!window.useNative) throw Error('old host cannot probe for an assistant')
          pings.push(args.value)
          if (window.alreadyRunning) acknowledge(args.value.nonce)
        }
        if(args.key==='launcher-request-v1') {
          launches.push(args.value)
          const {nonce}=args.value
          if(args.value.action==='stop') {
            if(args.value.session!==pair.session) throw Error('wrong stop session')
            store['desktop-v1']=null
            store['launcher-reply-v1']={nonce,status:'stopped',session:pair.session}
          } else {
            store['launcher-reply-v1']={nonce,status:'starting'}
            window.reply = (error) => {
              if(error) store['launcher-reply-v1']={nonce,status:'error',error}
              else {
                store['desktop-v1']=pair
                store['launcher-reply-v1']={nonce,status:'ready',session:pair.session}
              }
            }
          }
        }
      }
      else throw new Error('unknown operation ' + method)
    } else {
      const [input] = args
      calls.push({method, input, widget})
      switch(method){
        case 'llm.get': value=settings; break
        case 'llm.setEnabled': settings.enabled=input;value=settings;break
        case 'llm.models': {
          if(input.baseUrl.endsWith('/health')){
            if(!settings.enabled || input.apiKey || !input.clearApiKey || input.baseUrl!==pair.address+'/health') throw Error('unsafe probe')
            if(window.healthError) {
              window.rejectedProbes=(window.rejectedProbes || 0)+1
              channel.port1.postMessage({type:'result',id:r.id,ok:true,value:{ok:false,error:window.healthError}})
              return
            }
            value=['fdunav-health-v1','desktop-'+desktop,'cli-'+cli,'session-'+(window.session || pair.session),
              ...(cli==='ready'?pair.models.map(id=>'model-'+id):[]),...failed.map(id=>'failed-'+id)]
            if (window.hold) {
              window.releaseHealth=()=>channel.port1.postMessage({type:'result',id:r.id,ok:true,value:{ok:true,data:value}})
              return
            }
            break
          }
          value=pair.models
          const q=store['folder-request-v1']
          if(q?.action) {
            if (!window.cancel) pair.workspace.name=q.action==='reset'?'':'校园笔记'
            store['folder-request-v1']={nonce:q.nonce, workspace:pair.workspace,cancelled:!!window.cancel}
          }
          break
        }
        case 'llm.test':window.failed=[];value={elapsedMs:535};break
        case 'llm.save':settings={...input, hasApiKey:false, enabled:true};value=settings;break
        default:throw new Error(method)
      }
    }
    channel.port1.postMessage({type:'result',id:r.id,ok:true,value:r.method==='call'?{ok:true,data:value}:value})
  }
  target.contentWindow.postMessage({type:'fdunav:connect',apiVersion:1,pluginId:'local.fdunav.codex',
    surface:widget?'widget.codex-settings':'settings.llm',state:widget?{widget:widgetState}:{},
    capabilities:window.useNative?{settings:true,nativeHelper:true,nativeHelperPackage:window.bundled===true,helperLlm:window.scoped===true}:undefined},'*',[channel.port2])
}
iframe.onload = () => attach(iframe)
window.addWidget = () => {
  const w=iframe.cloneNode()
  w.id='widget'
  w.style.cssText='position:absolute;top:0;left:0;width:800px;height:720px'
  w.onload=()=>attach(w,true)
  document.body.append(w)
}
</script>"""

with sync_playwright() as playwright, ZipFile(plugin / 'package.zip') as package:
    browser = playwright.chromium.launch(executable_path=os.environ.get('FDUNAV_CHROMIUM') or which('chromium'), headless=True)
    page = browser.new_page(viewport={'width': 960, 'height': 980})
    seed=json.loads(package.read('native/host.json'))['defaults']
    page.add_init_script('window.seed = '+json.dumps(seed))
    reference=None
    if os.environ.get('FDUNAV_UI_DEPS'):
        fixture=json.loads(subprocess.check_output(['node',str(plugin/'tests/reference.mjs')]))
        reference=browser.new_page(viewport={'width':960,'height':980})
        reference.route('**/*', lambda route:route.abort())
        reference.set_content('<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><body><main id="root"></main></body></html>')
        reference.add_style_tag(content=fixture['css'])
        reference.add_script_tag(content=fixture['script'])
        expect(reference.locator('#llm-enable')).to_have_attribute('aria-checked','true')
        expect(reference.locator('#llm-model')).to_be_enabled()
    compare_count=0
    page.set_default_timeout(3500)
    failures = []
    page.on('pageerror', lambda err: failures.append(str(err)))

    def serve(route):
        url = route.request.url
        if url == 'https://host.invalid/':
            return route.fulfill(content_type='text/html', body=app)
        assert url.startswith('https://local.fdunav.codex/')
        path = url.split('https://local.fdunav.codex/')[1]
        if path not in package.namelist():
            return route.fulfill(status=404)
        mime = {'html':'text/html', 'css':'text/css', 'mjs':'text/javascript','svg':'image/svg+xml','json':'application/json'}[path.split('.')[-1]]
        text = package.read(path).decode()
        if path == 'fdunav.mjs':
            # Chromium does not have Electron's fdunav-plugin scheme. Only adapt the scheme check.
            assert text.count("'fdunav-plugin:'") == 1
            text = text.replace("'fdunav-plugin:'", "'https:'")
        return route.fulfill(content_type=mime+';charset=utf-8', body=text, headers={
            'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'"
        })

    page.route('**/*', serve)
    page.goto('https://host.invalid/')
    frame = page.frames[-1]
    get = lambda name: frame.locator('#'+name)
    def match_reference(width,mode,expanded=False):
        global compare_count
        if not reference:
            return
        reference.set_viewport_size(page.viewport_size)
        reference.emulate_media(color_scheme=mode,reduced_motion='reduce')
        selectors=['.llm-section-heading', '.llm-enable-field', '#llm-enable', '.llm-switch-track',
                   '#llm-base-url','#llm-api-key','#llm-model','.llm-model-control button','#llm-response-limit',
                   '.llm-limit-control span','.llm-prompts h3','.llm-prompts .llm-prompt-section','.llm-prompts .llm-prompt-toggle','.llm-prompts .llm-prompt-reset',
                   '.llm-panel .llm-actions','.llm-panel .primary-button','.llm-panel .llm-actions .secondary-button']
        if expanded:
            selectors += ['.llm-prompts textarea','.llm-prompts .llm-prompt-toolbar label',
                          '.llm-prompts .llm-prompt-body','.llm-prompts .llm-prompt-toggle .icon']
        measure='''selectors=>Object.fromEntries(selectors.map(s=>[s,[...document.querySelectorAll(s)].filter(item=>item.getClientRects().length).map(item=>{
          const r=item.getBoundingClientRect(), css=getComputedStyle(item)
          return [r.x,r.y-document.querySelector('.llm-panel .llm-section-heading').getBoundingClientRect().y,r.width,r.height,css.fontFamily,css.fontSize,css.fontWeight,css.lineHeight,
              css.padding,css.borderRadius,css.gap,css.backgroundColor,css.color,
              css.borderColor,css.borderWidth,css.transform,css.letterSpacing,
              item.getAttribute('aria-expanded'),item.getAttribute('aria-label'),item.getAttribute('maxlength'),
              item.matches('button,label,h3')?item.textContent.trim():null]
        })]))'''
        for panel in [frame,reference]:
            panel.evaluate('''async()=>{await new Promise(requestAnimationFrame)
              await Promise.all(document.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished.catch(()=>{})))
            }''')
        baseline=reference.evaluate(measure,selectors)
        actual=frame.evaluate(measure,selectors)
        for key in selectors:
            assert baseline[key] and len(baseline[key])==len(actual[key]),(key,len(baseline[key]),len(actual[key]))
            for a,b in zip(actual[key],baseline[key]):
                # The intentionally disabled API key field has the host disabled palette.
                end = 11 if key=='#llm-api-key' else len(a)
                assert a[:end]==b[:end], (width,mode,key,a,b)
                compare_count+=1
        if width==960 and mode=='light' and not expanded:
            reference.screenshot(animations='disabled',path=str(Path(gettempdir())/'fdunav-ui-original.png'))

    def expect_mode(selected,active):
        expect(get('mode-'+selected)).to_have_attribute('aria-pressed','true')
        expect(get('panel-'+selected)).to_be_visible()
        expect(get('effective')).to_have_attribute('data-mode',active)
        assert frame.locator('.mode-options [aria-pressed=true]').count()==1

    def reopen_settings():
        page.evaluate("""new Promise(resolve=>{
          iframe.addEventListener('load',()=>resolve(true),{once:true})
          iframe.src=iframe.src
        })""")
        expect(get('mode-api')).to_be_enabled()
    expect_mode('off','off')
    expect(get('panel-codex')).to_be_hidden()
    expect(get('disable-llm')).to_be_hidden()
    original=page.evaluate('settings')
    get('mode-api').click()
    expect_mode('api','off')
    expect(get('api-model')).to_have_text('legacy')
    expect(get('api-key-state')).to_have_text('已保存')
    expect(get('configure-api')).to_have_text('打开原版设置')
    if not page.evaluate('window.canSwitch'):
        get('configure-api').click()
        expect(get('mode-notice')).to_contain_text('暂时停用')
        expect(get('configure-api')).to_have_text('前往插件管理')
        get('configure-api').click()
        page.wait_for_function("window.route==='settings.plugins'")
        page.evaluate("window.route=''")
        assert page.evaluate('settings')==original
    assert page.evaluate("calls.every(x=>x.method==='llm.get')")
    get('restore-api').click()
    expect_mode('api','api')
    assert page.evaluate('settings')==dict(original,enabled=True)
    page.evaluate("store['desktop-v1']=pair;window.calls=[]")
    get('refresh').click()
    expect(get('mode-codex')).to_be_enabled()
    assert page.evaluate("calls.every(x=>x.method==='llm.get')")
    get('mode-codex').click()
    expect_mode('codex','api')
    expect(get('state')).to_contain_text('已配对')
    expect(get('effective')).to_contain_text('Codex 设置')
    expect(get('effective')).to_contain_text('自有 API · legacy')
    expect(get('connection-note')).to_contain_text('保留原密钥')
    get('clear').check()
    reopen_settings()
    expect_mode('codex','api')
    expect(get('state')).to_contain_text('已配对')
    expect(get('clear')).not_to_be_checked()
    assert page.evaluate("store['settings-panel-v1']")==dict(selected='codex',active='api')
    assert not page.evaluate("launches.length || hostEvents.length || calls.some(x=>['llm.save','llm.setEnabled'].includes(x.method))")
    page.evaluate("store['settings-panel-v1']={selected:'invalid',active:'api'}")
    reopen_settings()
    expect_mode('api','api')
    get('mode-codex').click()
    page.evaluate('settings.enabled=false')
    reopen_settings()
    expect_mode('off','off')
    page.evaluate('settings.enabled=true')
    get('refresh').click()
    expect(get('mode-api')).to_be_enabled()
    get('mode-codex').click()
    expect_mode('codex','api')
    expect(get('state')).to_contain_text('已配对')
    expect(get('llm-enable')).to_be_disabled()
    expect(get('save')).to_have_text('测试并启用 Codex')
    get('test').click()
    expect(get('message')).to_contain_text('本次测试成功')
    assert page.evaluate('settings')==dict(original,enabled=True)
    get('stop-codex').click()
    expect_mode('api','api')
    reopen_settings()
    expect_mode('api','api')
    assert page.evaluate('settings')==dict(original,enabled=True)
    assert page.evaluate("calls.every(x=>!['llm.save','llm.setEnabled'].includes(x.method))")
    assert page.evaluate("launches[0].action==='stop'&&store['codex-control-v1'].paused")
    page.evaluate("store['desktop-v1']=pair;window.calls=[]")
    get('mode-codex').click()
    expect_mode('codex','api')
    expect(get('state')).to_contain_text('已关闭')
    get('refresh').click()
    expect(get('mode-off')).to_be_enabled()
    frame.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_function("calls.filter(x=>x.method==='llm.get').length>=2")
    assert page.evaluate("calls.every(x=>x.method==='llm.get')")
    get('mode-off').click()
    expect_mode('off','api')
    assert page.evaluate('settings')==dict(original,enabled=True)
    get('disable-llm').click()
    expect_mode('off','off')
    assert page.evaluate('settings')==original
    page.evaluate("store['desktop-v1']=null;window.calls=[];window.launches=[]")
    get('mode-codex').click()
    expect(get('state')).to_contain_text('已关闭')
    expect(get('llm-enable')).to_be_disabled()
    expect(get('workspace-section')).to_be_hidden()
    expect(get('settings')).to_have_text('原版 LLM 设置')
    expect(get('mark')).to_have_attribute('alt','ChatGPT')
    original=page.evaluate('settings')
    get('start').click()
    expect(get('start')).to_be_disabled()
    expect(get('connection-note')).to_contain_text('正在启动')
    frame.evaluate("document.querySelector('#start').click()")
    assert page.evaluate('launches.length')==1
    assert sorted(page.evaluate('Object.keys(launches[0])'))==['action','nonce','time']
    page.evaluate('reply()')
    expect(get('state')).to_contain_text('已配对')
    expect_mode('codex','off')
    assert not page.evaluate("store['codex-control-v1'].paused")
    assert page.evaluate('settings')==original
    assert page.evaluate("calls.every(x=>x.method==='llm.get')")
    expect(get('llm-model')).to_have_value('gpt-6.1-terra')
    expect(get('llm-enable')).to_be_disabled()
    expect(get('llm-api-key')).to_be_disabled()
    get('clear').check()
    get('refresh').click()
    expect(get('clear')).not_to_be_checked()
    get('clear').check()
    get('llm-enable').click()
    expect(get('state')).to_contain_text('已连接')
    expect_mode('codex','codex')
    expect(get('start')).to_have_text('已启动')
    expect(get('start')).to_be_disabled()
    expect(get('llm-enable')).to_have_attribute('aria-checked','true')
    calls=page.evaluate('window.calls')
    calls=calls[:1+max(i for i,r in enumerate(calls) if r['method']=='llm.save')]
    saved=calls[-1]['input']
    assert calls[-1]['method']=='llm.save' and saved['apiKey']=='' and saved['clearApiKey']
    assert saved['model']=='gpt-6.1-terra' and saved['chatPrompt']=='保留提示词'
    assert saved['connectionTestPrompt']=='保留测试词'
    assert all(r['input']['apiKey']=='' and r['input']['clearApiKey']
               for r in calls if r['method'] in ('llm.test','llm.models'))
    assert [r['method'] for r in calls][-5:]==['llm.setEnabled','llm.models','llm.test','llm.get','llm.save']
    reopen_settings()
    expect_mode('codex','codex')
    expect(get('effective')).to_contain_text('全局生效中 · Codex · GPT-6.1 Terra')
    expect(get('state')).to_contain_text('已连接')
    expect(get('llm-enable')).to_have_attribute('aria-checked','true')
    assert frame.evaluate("document.querySelector('img').naturalWidth>0")
    get('refresh').click()
    expect(get('message')).to_be_hidden()
    expect(get('chat')).to_be_enabled()
    for width,mode in [(960,'light'),(960,'dark'),(761,'light'),(760,'dark'),(680,'light'),(380,'dark'),(320,'light')]:
        page.set_viewport_size({'width':width,'height':1040 if width>760 else 1340})
        page.emulate_media(color_scheme=mode,reduced_motion='reduce')
        page.mouse.move(0,0)
        frame.evaluate('window.scrollTo(0,0)')
        assert frame.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), width
        match_reference(width,mode)
        if (width,mode) in [(960,'light'),(380,'dark'),(320,'light')]:
            if width==380:
                get('workspace-label').click()
                page.mouse.move(0,0)
            page.screenshot(animations='disabled',path=str(Path(gettempdir())/f'fdunav-ui-{width}.png'))
        if reference:
            # Opening every native group includes all tool descriptions and the daily text areas.
            switch_all="document.querySelectorAll('.llm-prompts .llm-prompt-toggle').forEach(el=>el.click())"
            for panel in [reference,frame]: panel.evaluate(switch_all)
            match_reference(width,mode,True)
            for panel in [reference,frame]: panel.evaluate(switch_all)
    # An explicit desktop theme overrides the system theme in an embedded plugin frame.
    page.emulate_media(color_scheme="null",reduced_motion="reduce")
    page.evaluate("document.documentElement.style.colorScheme='dark'")
    frame.wait_for_function("matchMedia('(prefers-color-scheme: dark)').matches",timeout=1800)
    match_reference(320,'dark')
    page.evaluate("document.documentElement.style.colorScheme=''")
    get('pick').click()
    expect(get('workspace-label')).to_contain_text('校园笔记')
    page.evaluate('window.cancel=true')
    get('pick').click()
    expect(get('message')).to_contain_text('取消')
    expect(get('workspace-label')).to_contain_text('校园笔记')
    page.evaluate('window.cancel=false')
    get('reset').click()
    expect(get('workspace-label')).to_contain_text('自动')
    get('workspace-label').click()
    get('test').click()
    expect(get('message')).to_contain_text('本次测试成功 · 535 ms')
    get('chat').click()
    page.wait_for_function("window.route==='page.chat'")
    get('llm-base-url').fill('https://example.invalid')
    expect(get('models')).to_be_disabled()
    expect(get('save')).to_be_disabled()
    get('llm-base-url').fill(address)
    get('models').click()
    expect(get('message')).to_contain_text('已获取模型')
    page.evaluate("pair.models=['codex-default','other-model'];window.route=''")
    get('refresh').click()
    expect(get('connection-note')).to_contain_text('放弃')
    get('refresh').click()
    expect(get('message')).to_contain_text('未列出')
    expect(get('save')).to_be_disabled()
    get('llm-model').select_option('other-model')
    get('save').click()
    expect(get('message')).to_contain_text('已保存')
    assert page.evaluate('settings.model')=='other-model'
    page.evaluate("pair.models.push('gpt-6.1-terra');settings.extraPrompt='future';settings.toolDescriptions.extra_tool='动态工具'")
    get('refresh').click()
    expect(get('llm-model')).to_have_value('other-model')
    get('llm-tools-label').click()
    frame.get_by_label('extra_tool',exact=True).fill('新的工具说明')
    get('llm-tools-label').click()
    get('llm-extraPrompt-label').click()
    frame.locator('#llm-extraPrompt-body textarea').fill('新字段')
    get('llm-chatPrompt-label').click()
    frame.get_by_role('button',name='恢复默认聊天提示词').click()
    expect(frame.locator('#llm-chatPrompt-body textarea')).to_have_value(seed['chatPrompt'])
    get('llm-response-limit').fill('32')
    page.evaluate("settings.dailyInstructions='在其他页面同步'")
    get('save').click()
    expect(get('message')).to_contain_text('已保存')
    expect(get('llm-chatPrompt-label')).to_have_attribute('aria-expanded','true')
    assert page.evaluate("calls.filter(r=>r.method!=='llm.get'&&!r.input?.baseUrl?.endsWith('/health')).slice(-2).map(r=>r.method)")==['llm.save','llm.save']
    current=page.evaluate('settings')
    assert current['toolDescriptions']['extra_tool']=='新的工具说明' and current['extraPrompt']=='新字段'
    assert current['responseLimitMiB']==32 and current['dailyInstructions']=='在其他页面同步'
    get('llm-response-limit').fill('64')
    page.evaluate('settings.responseLimitMiB=128')
    get('llm-response-limit').press('Enter')
    expect(get('message')).to_contain_text('变化')
    assert page.evaluate('settings.responseLimitMiB')==128
    get('refresh').click()
    get('refresh').click()
    expect(get('llm-response-limit')).to_have_value('128')
    frame.evaluate("""document.querySelectorAll('.llm-prompts [aria-expanded=true]').forEach(el=>el.click())""")
    get('llm-enable').click()
    expect(get('llm-enable')).to_have_attribute('aria-checked','false')
    page.set_viewport_size({'width':960,'height':1080})
    page.evaluate("settings={...window.seed,enabled:false,baseUrl:'',model:'',hasApiKey:false};window.route=''")
    get('refresh').click()
    expect(get('state')).to_contain_text('已配对')
    expect(get('llm-enable')).to_be_enabled()
    frame.evaluate('window.scrollTo(0,0)')
    page.mouse.move(0,0)
    expect(get('llm-model')).to_be_disabled()
    expect(get('save')).to_be_disabled()
    expect(get('llm-base-url')).to_be_enabled()
    page.screenshot(animations='disabled',path=str(Path(gettempdir())/'fdunav-ui-first.png'))
    get('llm-base-url').fill(address)
    expect(get('workspace-section')).to_be_hidden()
    expect(get('llm-enable')).to_be_enabled()
    get('refresh').click()
    get('refresh').click()
    expect(get('workspace-section')).to_be_visible()
    get('llm-enable').click()
    expect(get('llm-enable')).to_have_attribute('aria-checked','true')
    assert page.evaluate('settings.model')=='gpt-6.1-terra'
    page.evaluate("Object.assign(pair,{protocol:1,transport:'codex',capabilities:{workspace:false}})")
    get('refresh').click()
    expect(get('workspace-section')).to_be_hidden()
    page.evaluate("pair.capabilities.workspace=true")
    get('refresh').click()
    expect(get('workspace-section')).to_be_visible()
    expect(get('state')).to_have_attribute('data-online','true')

    def resume():
        frame.evaluate("document.dispatchEvent(new Event('visibilitychange'))")

    # Observe a desktop exit while the user is editing. The live CLI can still serve requests.
    get('llm-response-limit').fill('33')
    get('mode-api').click()
    expect_mode('api','codex')
    expect(get('restore-api')).to_be_hidden()
    get('mode-codex').click()
    expect(get('llm-response-limit')).to_have_value('33')
    page.evaluate("desktop='offline'")
    expect(get('state')).to_contain_text('桌面端已退出',timeout=5000)
    expect(get('start')).to_be_disabled()
    expect(get('start')).to_have_text('已启动')
    expect(get('state')).to_have_attribute('data-online','false')
    expect(get('connection-note')).to_contain_text('仅 CLI 可用')
    expect(get('llm-response-limit')).to_have_value('33')
    page.evaluate("desktop='running'")
    resume()
    expect(get('state')).to_contain_text('已连接')
    expect(get('llm-response-limit')).to_have_value('33')
    get('refresh').click()
    get('refresh').click()
    expect(get('llm-response-limit')).to_have_value(str(seed['responseLimitMiB']))
    page.evaluate("desktop='offline'")
    resume()
    expect(get('state')).to_contain_text('桌面端已退出')
    expect(get('chat')).to_be_enabled()
    page.evaluate("cli='offline'")
    resume()
    expect(get('state')).to_contain_text('桌面端已退出')
    expect(get('connection-note')).to_contain_text('没有可用的 CLI')
    expect(get('chat')).to_be_disabled()
    page.evaluate("desktop='unknown';cli='ready'")
    resume()
    expect(get('state')).to_contain_text('桌面端状态未知')
    page.evaluate("desktop='running';cli='offline'")
    resume()
    expect(get('state')).to_contain_text('CLI 不可用')
    expect(get('chat')).to_be_disabled()
    page.evaluate("cli='checking'")
    resume()
    expect(get('state')).to_contain_text('正在验证模型')
    expect(get('state')).to_have_attribute('data-online','false')
    expect(get('chat')).to_be_disabled()
    expect(get('start')).to_be_disabled()
    page.evaluate("desktop='offline'")
    expect(get('state')).to_contain_text('桌面端已退出',timeout=4500)
    expect(get('connection-note')).to_contain_text('正在验证')
    page.evaluate("desktop='running';cli='unknown'")
    expect(get('state')).to_contain_text('模型待确认',timeout=4500)
    page.evaluate("cli='ready'")
    expect(get('state')).to_contain_text('已连接',timeout=4500)
    page.evaluate("cli='ready';failed=['gpt-6.1-terra']")
    resume()
    expect(get('state')).to_contain_text('模型请求失败')
    get('test').click()
    expect(get('state')).to_contain_text('已连接')
    page.evaluate("pair.models=['codex-default','other-model']")
    resume()
    expect(get('state')).to_contain_text('模型不可用')
    expect(get('chat')).to_be_disabled()
    page.evaluate("pair.models.push('gpt-6.1-terra');window.session=crypto.randomUUID()")
    resume()
    expect(get('state')).to_contain_text('配对已失效')
    expect(get('start')).to_be_enabled()
    page.evaluate("window.session='';window.healthError='HTTP 404'")
    resume()
    expect(get('state')).to_contain_text('旧版连接')
    page.evaluate("window.healthError='HTTP 502'")
    resume()
    expect(get('state')).to_contain_text('连接已断开')
    expect(get('chat')).to_be_disabled()
    expect(get('start')).to_have_text('启动连接')
    expect(get('start')).to_be_enabled()
    page.evaluate("window.healthError=''")
    get('refresh').click()
    expect(get('state')).to_contain_text('已连接')

    page.evaluate("window.rejectedProbes=0;window.healthError='正在获取模型，请等待完成。'")
    resume()
    page.wait_for_function('window.rejectedProbes>=2')
    expect(get('state')).to_contain_text('待验证')
    page.evaluate("window.healthError=''")
    expect(get('state')).to_contain_text('已连接',timeout=4500)

    # A stalled response expires the previous success. A newer session supersedes a delayed reply.
    page.evaluate("window.hold=true")
    page.wait_for_function('!!window.releaseHealth',timeout=5000)
    expect(get('state')).to_have_attribute('data-online','false',timeout=7600)
    expect(get('chat')).to_be_disabled()
    page.evaluate("window.hold=false;pair.session=crypto.randomUUID();desktop='offline'")
    resume()
    page.evaluate("window.releaseHealth()")
    expect(get('state')).to_contain_text('桌面端已退出')
    expect(get('start')).to_be_disabled()
    page.evaluate("desktop='running';window.healthError='HTTP 502'")
    resume()
    expect(get('state')).to_contain_text('连接已断开')
    page.evaluate("window.healthError=''")
    original=page.evaluate('settings')
    get('start').click()
    expect(get('connection-note')).to_contain_text('正在启动')
    page.evaluate("reply(pair.address)")
    expect(get('state')).to_contain_text('启动未完成')
    expect(get('connection-note')).to_contain_text('启动失败')
    assert address not in frame.locator('body').inner_text()
    get('llm-response-limit').fill('31')
    get('start').click()
    expect(get('connection-note')).to_contain_text('正在启动')
    page.evaluate("reply()")
    expect(get('state')).to_contain_text('已连接')
    expect(get('start')).to_have_text('已启动')
    expect(get('start')).to_be_disabled()
    expect(get('llm-response-limit')).to_have_value('31')
    assert page.evaluate('settings')==original
    page.evaluate("settings.hasApiKey=true;settings.baseUrl='https://example.invalid'")
    resume()
    expect(get('state')).to_contain_text('设置已变化')
    expect(get('save')).to_be_disabled()
    expect(get('llm-response-limit')).to_have_value('31')
    page.evaluate("settings.hasApiKey=false;settings.baseUrl=pair.address")
    resume()
    expect(get('state')).to_contain_text('已连接')
    get('stop-codex').click()
    expect(get('connection-note')).to_contain_text('放弃')
    assert page.evaluate('settings.enabled')
    get('stop-codex').click()
    expect_mode('off','off')
    assert page.evaluate("!settings.enabled && settings.baseUrl===pair.address && store['codex-control-v1'].paused")
    get('mode-api').click()
    expect(get('restore-api')).to_be_hidden()
    get('mode-codex').click()
    expect(get('state')).to_contain_text('已关闭')
    get('llm-base-url').fill(address)
    get('llm-enable').click()
    expect(get('state')).to_contain_text('已连接')
    get('refresh').click()
    expect(get('llm-enable')).to_have_attribute('aria-checked','true')
    expect(get('state')).to_contain_text('已连接')
    assert page.evaluate("!store['desktop-v1'] && !JSON.stringify(store['codex-control-v1']).includes(pair.address)")
    get('llm-response-limit').fill('32')
    get('settings').click()
    expect(get('connection-note')).to_contain_text('放弃')
    expect(get('llm-response-limit')).to_have_value('32')
    assert not page.evaluate('window.native')
    if not page.evaluate('window.canSwitch'):
        expect(get('connection-note')).to_contain_text('暂时停用')
        expect(get('settings')).to_have_text('打开插件管理')
    get('settings').click()
    if page.evaluate('window.canSwitch'):
        page.wait_for_function('window.native')
    else:
        page.wait_for_function("window.route==='settings.plugins'")
    assert page.evaluate("window.route!=='settings.llm'")

    page.goto('https://host.invalid/')
    frame=page.frames[-1]
    expect_mode('off','off')
    get('mode-codex').click()
    page.evaluate("addWidget()")
    page.wait_for_function("widgetEvents.some(x=>x.method==='getState')")
    widget=page.frames[-1]
    win=lambda name:widget.locator('#'+name)
    expect(win('widget-titlebar')).to_be_visible()
    page.evaluate('setWidget({visible:true,locked:true})')
    expect(win('widget-status')).to_contain_text('锁定')
    assert not page.evaluate('calls.some(x=>x.widget)')
    page.evaluate('setWidget({locked:false})')
    expect(win('mode-off')).to_have_attribute('aria-pressed','true')
    page.wait_for_function("widgetEvents.some(x=>x.method==='setDragRegions')")
    drag=page.evaluate("widgetEvents.filter(x=>x.method==='setDragRegions').at(-1).args[0]")
    assert 0 < drag['width'] <= win('widget-close').bounding_box()['x'] and drag['height']>0
    win('mode-api').click()
    page.wait_for_function("store['widget-panel-v1']?.selected==='api'")
    assert page.evaluate("store['settings-panel-v1'].selected==='codex'")
    win('configure-api').click()
    page.wait_for_function("window.route==='settings.llm'")
    expect(win('widget-titlebar')).to_be_visible()
    assert not page.evaluate("window.native")
    win('mode-codex').click()
    win('start').click()
    expect(win('connection-note')).to_contain_text('正在启动')
    frame.evaluate("document.getElementById('start').click()")
    expect(get('mode-notice')).to_contain_text('另一窗口')
    assert page.evaluate('launches.length')==1
    page.evaluate('reply()')
    expect(win('state')).to_contain_text('已配对')
    expect(get('state')).to_contain_text('已配对',timeout=5000)
    win('clear').check()
    win('llm-enable').click()
    expect(win('state')).to_contain_text('已连接')
    expect(get('state')).to_contain_text('已连接',timeout=5000)
    assert page.evaluate("calls.filter(x=>x.method==='llm.save').length") == 1
    page.locator('#widget').screenshot(animations='disabled',path=str(Path(gettempdir())/'fdunav-ui-widget.png'))
    win('llm-response-limit').fill('26')
    page.evaluate('setWidget({locked:true})')
    expect(win('state')).to_have_attribute('data-online','false')
    page.evaluate('setWidget({locked:false})')
    expect(win('state')).to_contain_text('已连接')
    expect(win('llm-response-limit')).to_have_value('26')
    page.evaluate("document.querySelector('#widget').style.width='380px'")
    page.wait_for_function("widgetEvents.filter(x=>x.method==='setDragRegions').at(-1).args[0].width<380")
    assert widget.evaluate("document.querySelector('main').scrollWidth <= innerWidth")
    win('widget-close').click()
    expect(win('widget-status')).to_contain_text('放弃')
    assert not page.evaluate('window.widgetClosed')
    win('widget-close').click()
    page.wait_for_function("window.widgetClosed==='codex-settings'")

    page.add_init_script('window.useNative=true;window.version='+json.dumps(json.loads(package.read('plugin.json'))['version']))
    page.goto('https://host.invalid/')
    frame=page.frames[-1]
    expect_mode('off','off')
    get('mode-api').click()
    expect_mode('api','off')
    assert page.evaluate('!hostEvents.length && !pings.length && !launches.length')
    get('mode-codex').click()
    page.wait_for_function('pings.length===1')
    expect(get('bind-external')).to_be_visible()
    assert page.evaluate("!hostEvents.some(x=>x.args[0]==='wake') && !launches.length")
    get('start').click()
    page.wait_for_timeout(650)
    assert page.evaluate("pings.length===1 && !hostEvents.some(x=>x.args[0]==='wake') && !launches.length")
    page.evaluate("acknowledge(pings[0].nonce)")
    page.wait_for_function('launches.length===1')
    page.evaluate('reply()')
    expect(get('state')).to_contain_text('已配对')
    assert page.evaluate("!hostEvents.some(x=>x.args[0]==='wake')")
    frame.evaluate("constNow => { const now=Date.now; Date.now=()=>now()+constNow }", 17000)
    page.evaluate("window.alreadyRunning=true")
    get('start').click()
    page.wait_for_function("launches.length===2")
    assert page.evaluate("pings.length===2 && !hostEvents.some(x=>x.args[0]==='wake')")
    page.evaluate('reply()')
    expect(get('state')).to_contain_text('已配对')

    page.goto('https://host.invalid/')
    frame=page.frames[-1]
    expect_mode('off','off')
    get('mode-codex').click()
    page.wait_for_function('pings.length===1')
    get('start').click()
    expect(get('connection-note')).to_contain_text('正在联系已安装')
    frame.evaluate("() => { const now=Date.now; Date.now=()=>now()+17000 }")
    expect(get('bind-external')).to_be_visible()
    assert page.evaluate("!hostEvents.some(x=>x.args[0]==='wake') && !launches.length")
    page.evaluate("window.wakeResult={ok:false,code:'cancelled'}")
    get('bind-external').click()
    expect(get('connection-note')).to_contain_text('已取消唤醒')
    assert page.evaluate("hostEvents.filter(x=>x.args[0]==='wake').length===1 && !launches.length")

    page.goto('https://host.invalid/')
    frame=page.frames[-1]
    expect_mode('off','off')
    page.evaluate("store['desktop-v1']=pair")
    get('refresh').click()
    get('mode-codex').click()
    expect(get('state')).to_contain_text('等待启动')
    expect(get('stop-codex')).to_be_hidden()
    expect(get('test')).to_be_disabled()
    assert page.evaluate("!hostEvents.some(x=>x.args[0]==='wake') && !launches.length")

    page.add_init_script('window.bundled=true')
    page.goto('https://host.invalid/')
    frame=page.frames[-1]
    expect_mode('off','off')
    get('mode-codex').click()
    page.wait_for_function('pings.length===1')
    expect(get('connection-note')).to_contain_text('授权随插件安装的本机助手')
    expect(get('bind-external')).to_be_hidden()
    frame.evaluate("document.querySelector('#start').addEventListener('click',()=>window.clicked=Date.now(),true)")
    get('start').click()
    expect(get('connection-note')).to_contain_text('正在等待助手确认')
    page.wait_for_function('pings.length===2')
    assert 0 <= page.evaluate("hostEvents.find(x=>x.args[0]==='wake').time")-frame.evaluate('window.clicked') < 1000
    assert page.evaluate("!launches.length && pings[0].nonce!==pings[1].nonce")
    page.evaluate("acknowledge(pings[0].nonce)")
    page.wait_for_timeout(500)
    assert not page.evaluate('launches.length')
    page.evaluate("acknowledge(pings[1].nonce)")
    page.wait_for_function('launches.length===1')
    page.evaluate('reply()')
    expect(get('state')).to_contain_text('已配对')
    assert page.evaluate("calls.every(x=>x.method==='llm.get')")
    frame.evaluate("n=>{const now=Date.now; Date.now=()=>now()+n}",17000)
    page.evaluate("window.wakeResult={ok:false,code:'cancelled',error:pair.address}")
    get('start').click()
    expect(get('connection-note')).to_contain_text('已取消唤醒')
    expect(get('bind-external')).to_be_hidden()
    assert address not in frame.locator('body').inner_text()
    assert page.evaluate("pings.length===2 && launches.length===1")
    get('settings').click()
    page.wait_for_function('window.native')
    assert page.evaluate("hostEvents.at(-1).args[0]==='showOriginal'")
    page.goto('https://host.invalid/')
    frame=page.frames[-1]
    expect_mode('off','off')
    page.evaluate('window.alreadyRunning=true')
    get('mode-codex').click()
    expect(get('connection-note')).to_contain_text('助手已待命')
    get('start').click()
    page.wait_for_function('launches.length===1')
    assert page.evaluate("pings.length===1 && !hostEvents.some(x=>x.args[0]==='wake')")
    page.evaluate('reply()')
    expect(get('state')).to_contain_text('已配对')
    page.evaluate('widgetState.visible=true;addWidget()')
    page.wait_for_function("!!window.setWidget")
    widget=page.frames[-1]
    win('settings').click()
    page.wait_for_function("window.route==='settings.llm'")
    assert page.evaluate("hostEvents.some(x=>x.method==='settings' && x.args[0]==='open')")
    assert not page.evaluate('window.native')
    page.add_init_script('window.scoped=true;window.alreadyRunning=true')
    page.goto('https://host.invalid/')
    frame=page.frames[-1]
    expect_mode('off','off')
    page.evaluate('settings.enabled=true')
    get('refresh').click()
    expect_mode('api','api')
    saved_api=page.evaluate('settings')
    get('mode-codex').click()
    expect(get('takeover')).to_have_attribute('aria-checked','true')
    expect(get('legacy-enable')).to_be_hidden()
    expect(get('keyWarning')).to_be_hidden()
    expect(get('start')).to_have_text('启动并接管')
    assert not page.evaluate("launches.length || hostEvents.some(x=>x.args[0]==='wake')")
    page.evaluate('window.delayedPreferences=[]')
    frame.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_function('delayedPreferences.length===1')
    get('takeover').click()
    expect(get('takeover')).to_have_attribute('aria-checked','false')
    expect(get('takeover')).to_be_enabled()
    page.evaluate('delayedPreferences.shift()()')
    page.wait_for_function('delayedPreferences.length===1')
    get('mode-api').click()
    get('mode-codex').click()
    expect(get('takeover')).to_have_attribute('aria-checked','false')
    assert page.evaluate("store['takeover-v1']===false && !launches.length")
    page.evaluate('delayedPreferences.shift()(); window.delayedPreferences=null')
    reopen_settings()
    expect(get('takeover')).to_have_attribute('aria-checked','false')
    get('start').click()
    page.wait_for_function('launches.length===1')
    page.evaluate('reply()')
    expect(get('state')).to_contain_text('已配对')
    assert page.evaluate('settings')==saved_api
    page.evaluate("window.binding='running';window.failSwitch=true;window.hold=true")
    frame.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    get('takeover').click()
    page.wait_for_function('launches.length===2')
    page.evaluate('reply()')
    expect(get('mode-notice')).to_contain_text('模拟测试失败')
    assert page.evaluate('settings')==saved_api
    page.evaluate('window.failSwitch=false;window.hold=false;window.releaseHealth?.()')
    get('start').click()
    page.wait_for_function('launches.length===3')
    page.evaluate('reply()')
    expect(get('state')).to_contain_text('已接管全局 LLM')
    expect_mode('codex','codex')
    reopen_settings()
    expect(get('state')).to_contain_text('已接管全局 LLM')
    get('mode-api').click()
    get('return-previous').click()
    expect_mode('api','api')
    assert page.evaluate('settings')==saved_api
    assert page.evaluate("calls.every(x=>x.method!=='llm.save' && x.method!=='llm.setEnabled')")
    assert not failures, failures
    print('UI: takeover default, opt-out, failure, recovery, persistence, API Key, Codex and off modes, pairing, model tests and original settings access passed.')
    if reference:
        print(f'Native LlmPanel.tsx: {compare_count} control comparisons (collapsed and expanded, 7 viewport/theme combinations plus parent theme override) passed. API key palette intentionally disabled.')
    browser.close()
