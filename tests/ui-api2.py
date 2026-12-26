"""Offline API 2 renderer checks. Serve the production UI with a simulated SDK adapter."""
import os
from pathlib import Path
from shutil import which
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
host = """<!doctype html><meta charset="utf-8">
<style>body{margin:0}iframe{height:820px;width:760px;display:block;border:none}</style>
<script>
const listeners = []
const profiles = [{id:'account',name:'主配置',model:'original',hasApiKey:true},
                  {id:'second',name:'备用',model:'backup',hasApiKey:false}]
const settings = {enabled:true, model:'original',hasApiKey:true,responseLimitMiB:64,
    chatPrompt:'原始聊天', dailyInstructions:'日程', connectionTestPrompt:'测试',
    toolDescriptions:{remember:'记忆',search:'检索'}}
const state = {revision:1, running:false, ownsGlobal:false, automatic:false, recovery:'',
    settings, profiles, activeProfileId:'account', preferredModel:'alpha',
    models:[], preferences:{}, efforts:{}, workspace:null}
const widget = {visible:false, locked:false}
const ops = []
let readCount=0, drag=0, failed='', delayRead=false, delayWrite=false, release, route='', draft
function emit(){for(const fn of listeners) fn()}
function update(key, value){state[key]=value;state.revision++;emit()}
function setWidget(flags) {Object.assign(widget,flags);window.widgetEvent({widget:{...widget}})}
async function snapshot(){
    ++readCount
    const response=structuredClone(state)
    if(delayRead) {delayRead=false;await new Promise(resolve=>{release=resolve})}
    return response
}
async function action(name,input,signal){
    if(input.revision!==state.revision)throw Error('stale revision')
    ops.push({name,input})
    if(failed===name){failed='';throw Error('未能连接 http://127.0.0.1:12345/secret/v1')}
    if(delayWrite){
        delayWrite=false
        await new Promise((resolve,reject)=>{
          release=resolve
          signal?.addEventListener('abort',()=>reject(signal.reason),{once:true})
        })
    }
    function take(){
        state.ownsGlobal=true;state.priorId=state.activeProfileId
        state.settings={...settings,hasApiKey:false,enabled:true,model:input.model||'alpha'}
        state.activeProfileId='personal-codex'
    }
    switch(name){
    case 'start':
        state.running=true;state.models=['alpha','beta'];state.workspace={name:'',missing:false}
        state.efforts={alpha:{supported:['low','high'],fallback:'high'},beta:{supported:['medium'],fallback:'medium'}}
        if(input.automatic)take()
        break
    case 'stop':
        state.running=false;state.models=[];state.workspace=null
    case 'restore':
        state.recovery='';state.ownsGlobal=false;state.settings={...settings};state.activeProfileId='account'
        break
    case 'restoreOff':
        state.ownsGlobal=false;state.settings={...settings,enabled:false};state.activeProfileId='account'
        break
    case 'takeover':take();break
    case 'automatic':state.automatic=input.enabled;break
    case 'activateProfile':
        state.activeProfileId=input.id
        const selected=profiles.find(p=>p.id===input.id)
        Object.assign(state.settings,{model:selected.model,hasApiKey:selected.hasApiKey})
        break
    case 'setEnabled':state.settings.enabled=input.enabled;break
    case 'effort':state.preferences[input.model]=input.level;break
    case 'workspace':state.workspace.name=input.mode==='pick'?'项目':'';break
    case 'save':draft=input.edits;Object.assign(state.settings,input.edits,{model:input.model});break
    case 'test': case 'models': case 'disable':break
    default:throw Error('Unexpected action '+name)
    }
    state.revision++;emit()
    return {...structuredClone(state),elapsedMs:215}
}
window.connect = isWidget => ({
    widget:isWidget, state:{widget}, snapshot, action, theme:'dark',
    onChanged(fn){listeners.push(fn)}, onTheme(fn){if(!isWidget)window.theme=fn},
    onState(fn){window.widgetEvent=fn},
    async navigate(path){route=path},async showOriginal(){route='original'},
    async close(){route='close'}, async setDragRegions(regions){if(regions[0].width>0)drag++}
})
</script><iframe id="settings" src="/index.html"></iframe><iframe id="widget" src="/index.html?widget=1"></iframe>"""

def serve(route):
    url = urlparse(route.request.url)
    if url.netloc != 'fixture.invalid':
        return route.abort()
    if url.path == '/':
        return route.fulfill(content_type='text/html', body=host)
    if url.path == '/fdunav.mjs':
        return route.fulfill(content_type='text/javascript',
                             body="export async function connect(){return parent.connect(!!location.search)}")
    path = (root / ('page.mjs' if url.path == '/page.js' else url.path[1:])).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        return route.fulfill(status=404)
    types = {'.html': 'text/html', '.mjs': 'text/javascript', '.css': 'text/css',
             '.json': 'application/json', '.svg': 'image/svg+xml'}
    return route.fulfill(content_type=types[path.suffix], body=path.read_bytes())

def check_suspended_layout(page):
    # Chromium may defer child resize/intersection notifications after the
    # host restores a hidden iframe. No focus or host event wakes this test.
    page.add_init_script("""if (window !== top) {
        window.ResizeObserver = window.IntersectionObserver = class {
            observe() {} unobserve() {} disconnect() {}
        }
    }""")
    page.route('**/*',serve)
    page.route('https://fixture.invalid/', lambda route: route.fulfill(content_type='text/html',
               body=host.replace('<iframe id="settings"', '<iframe style="display:none" id="settings"')))
    page.goto('https://fixture.invalid/')
    view = page.frame_locator('#settings')
    button = view.locator('#mode-codex')
    expect(view.locator('main')).to_have_attribute('inert','')
    assert page.evaluate('readCount') == 0
    page.evaluate("document.querySelector('#settings').style.display=''")
    expect(button).to_be_enabled(timeout=1600)
    for i in range(2):
        page.evaluate("document.querySelector('#settings').style.display='none';emit()")
        expect(button).to_be_disabled()
        reads = page.evaluate('readCount')
        page.evaluate("emit();emit()")
        assert page.evaluate('readCount') == reads
        page.evaluate("document.querySelector('#settings').style.display=''")
        expect(button).to_be_enabled(timeout=1600)
        assert page.evaluate('readCount') > reads
    assert page.evaluate('ops.length') == 0
    print('PASS initial and repeated zero-size frames recover without resize, intersection or focus callbacks')
    page.close()

def check_intent(page):
    page.route('**/*',serve)
    page.set_default_timeout(4500)
    page.goto('https://fixture.invalid/')
    view = page.frame_locator('#settings')
    get = lambda key:view.locator('#'+key)
    click = lambda key:get(key).click()
    click('mode-codex')
    get('start').dblclick()
    expect(get('stop-codex')).to_be_visible()
    assert page.evaluate('ops.map(x=>x.name)')==['start'],page.evaluate('ops.map(x=>x.name)')
    click('takeover')
    page.wait_for_function("ops.length>1")
    print('Running switch actions',page.evaluate('ops.slice(1).map(x=>x.name)'))
    assert not page.evaluate('state.ownsGlobal'), 'changing the next-start preference took over this session'
    assert page.evaluate('state.automatic')
    expect(get('takeover')).to_have_attribute('aria-checked','true')
    click('start')
    expect(get('effective')).to_have_attribute('data-mode','codex')
    click('mode-api')
    expect(get('profile-label')).to_have_text('接管前配置')
    expect(get('api-profile')).to_have_value('account')
    expect(get('api-profile')).to_be_disabled()
    expect(get('activate-profile')).to_be_hidden()
    click('mode-codex')
    page.evaluate(r"update('settings',{...state.settings,chatPrompt:'first\r\nsecond'})")
    field=get('llm-chatPrompt-body').locator('textarea')
    expect(field).to_have_value('first\nsecond')
    assert not get('chat').is_disabled(), 'CRLF in a persisted prompt was treated as a new draft'
    assert get('save').is_disabled()
    get('llm-model').select_option('beta')
    page.evaluate('delayWrite=true; release=null')
    click('save')
    expect(get('cancel-request')).to_have_text('取消测试')
    click('cancel-request')
    page.evaluate('release()')
    expect(get('save')).to_have_text('测试并保存')
    assert page.evaluate('state.settings.model') == 'alpha'
    expect(get('llm-model')).to_have_value('beta')
    get('llm-model').select_option('alpha')
    click('release')
    expect(get('effective')).to_have_attribute('data-mode','api')
    expect(get('takeover')).to_have_attribute('aria-checked','true')
    click('takeover')
    click('start')
    click('stop-codex')
    click('start')
    expect(get('effective')).to_have_attribute('data-mode','api')
    assert not page.evaluate('state.automatic')
    assert page.evaluate("ops.filter(x=>x.name==='takeover').length") == 2
    page.evaluate('delayWrite=true;release=null')
    click('start')
    expect(get('cancel-request')).to_be_visible()
    get('cancel-request').press('Escape')
    expect(get('start')).to_be_enabled()
    page.evaluate('release()')
    assert not page.evaluate('state.ownsGlobal')
    page.evaluate('delayWrite=true;release=null')
    click('models')
    click('cancel-request')
    expect(get('models')).to_be_enabled()
    assert not page.evaluate('state.ownsGlobal')
    print('PASS distinct start preferences, double click, CRLF and Escape/click cancellation')

def check(page):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', serve)
    page.set_default_timeout(4500)
    page.goto('https://fixture.invalid/')
    view = page.frame_locator('#settings')
    window = page.frame_locator('#widget')
    get = lambda key: view.locator('#' + key)
    click = lambda key: get(key).click()
    evaluate = page.evaluate
    expect(get('effective')).to_have_attribute('data-mode','api')
    expect(window.locator('main')).to_be_hidden()
    expect(view.locator('html')).to_have_attribute('data-theme','dark')
    evaluate("theme('light')")
    expect(view.locator('html')).to_have_attribute('data-theme','light')
    click('mode-off')
    get('mode-off').press('ArrowLeft')
    expect(get('mode-codex')).to_be_focused()
    expect(get('mode-codex')).to_have_attribute('aria-selected','true')
    get('mode-codex').press('Home')
    expect(get('mode-api')).to_be_focused()
    get('mode-api').press('End')
    expect(get('mode-off')).to_be_focused()
    click('mode-codex')
    assert evaluate('ops.length') == 0
    expect(get('takeover')).to_have_attribute('aria-checked','false')
    evaluate("delayRead=true;emit()")
    click('start')
    expect(get('llm-model')).to_have_value('alpha')
    evaluate('release()')
    expect(get('effective')).to_have_attribute('data-mode','api')
    expect(get('state')).to_contain_text('已连接')
    assert evaluate('ops[0].input.automatic') is False
    click('test')
    expect(get('message')).to_contain_text('215 ms')
    expect(get('llm-effort')).to_have_value('high')
    get('llm-effort').select_option('low')
    get('llm-model').select_option('beta')
    expect(get('llm-effort')).to_be_disabled()
    expect(get('llm-effort')).to_have_value('medium')
    get('llm-model').select_option('alpha')
    expect(get('llm-effort')).to_have_value('low')
    click('workspace-label')
    click('pick')
    expect(get('workspace-label')).to_contain_text('项目')
    click('reset')
    expect(get('workspace-label')).to_contain_text('自动')
    evaluate("failed='takeover'")
    click('start')
    expect(get('mode-notice')).to_have_attribute('role','alert')
    assert 'secret' not in get('mode-notice').inner_text()
    assert not evaluate('state.automatic || state.ownsGlobal')
    click('start')
    expect(get('effective')).to_have_attribute('data-mode','codex')
    assert evaluate("ops.slice(-2).map(x=>x.name)") == ['takeover','takeover']
    assert not evaluate('state.automatic')
    get('llm-model').select_option('beta')
    expect(get('model-change')).to_contain_text('alpha')
    expect(get('save')).to_have_text('测试并保存')
    expect(get('chat')).to_be_disabled()
    get('llm-model').select_option('alpha')
    expect(get('model-change')).to_be_hidden()
    click('llm-chatPrompt-label')
    prompt = get('llm-chatPrompt-body').locator('textarea')
    prompt.fill('草稿')
    evaluate('''() => {
        const frame = document.querySelector('#settings')
        frame.style.display = 'none'
        frame.contentDocument.querySelector('#takeover').click()
    }''')
    page.wait_for_function("document.querySelector('#settings').contentDocument.querySelector('main').inert")
    assert not evaluate("ops.some(x=>x.name==='automatic')")
    reads = evaluate("readCount")
    evaluate("update('preferences',{alpha:'high'})")
    assert evaluate('readCount') == reads
    evaluate("document.querySelector('#settings').style.display=''")
    expect(get('mode-codex')).to_be_enabled()
    assert evaluate('readCount') > reads
    expect(get('llm-effort')).to_have_value('high')
    expect(prompt).to_have_value('草稿')
    evaluate("update('settings',{...state.settings,chatPrompt:'来自另一窗口'})")
    expect(get('conflict')).to_be_visible()
    expect(prompt).to_have_value('草稿')
    expect(prompt).to_be_enabled()
    expect(prompt).not_to_be_editable()
    expect(get('save')).to_be_disabled()
    click('refresh')
    click('cancel-action')
    expect(prompt).to_have_value('草稿')
    click('refresh')
    click('confirm-action')
    expect(prompt).to_have_value('来自另一窗口')
    prompt.fill(' ')
    click('save')
    expect(get('message')).to_have_attribute('role','alert')
    prompt.fill('保存的聊天提示词')
    click('save')
    expect(get('message')).to_contain_text('已保存')
    assert evaluate('draft') == {'chatPrompt':'保存的聊天提示词'}
    click('chat')
    assert evaluate('route') == 'page.chat'
    evaluate("document.querySelector('#settings').style.width='320px'")
    assert view.locator('body').evaluate('node=>node.scrollWidth<=innerWidth')
    expect(view.locator('[role=tablist]')).to_have_attribute('aria-orientation','vertical')
    get('mode-codex').press('ArrowDown')
    expect(get('mode-off')).to_be_focused()
    get('mode-off').press('ArrowUp')
    expect(get('mode-codex')).to_be_focused()
    evaluate("document.querySelector('#settings').style.width='760px'")
    click('mode-api')
    expect(get('profile-label')).to_have_text('接管前配置')
    expect(get('api-profile')).to_have_value('account')
    expect(get('api-profile')).to_be_disabled()
    expect(get('activate-profile')).to_be_hidden()
    click('mode-codex')
    page.evaluate(r"update('settings',{...state.settings,chatPrompt:'first\r\nsecond'})")
    field=get('llm-chatPrompt-body').locator('textarea')
    expect(field).to_have_value('first\nsecond')
    assert not get('chat').is_disabled(), 'CRLF in a persisted prompt was treated as a new draft'
    assert get('save').is_disabled()
    get('llm-model').select_option('beta')
    page.evaluate('delayWrite=true; release=null')
    click('save')
    expect(get('cancel-request')).to_have_text('取消测试')
    click('cancel-request')
    page.evaluate('release()')
    expect(get('save')).to_have_text('测试并保存')
    assert page.evaluate('state.settings.model') == 'alpha'
    expect(get('llm-model')).to_have_value('beta')
    get('llm-model').select_option('alpha')
    click('release')
    expect(get('effective')).to_have_attribute('data-mode','api')
    assert not evaluate('state.automatic')
    evaluate('setWidget({visible:true})')
    widget = lambda key: window.locator('#'+key)
    widget('mode-codex').click()
    expect(widget('state')).to_contain_text('已连接')
    assert evaluate('drag') > 0
    evaluate('delayWrite=true;release=null')
    widget('start').click()
    page.wait_for_function("typeof release==='function'")
    evaluate("setWidget({locked:true});release()")
    expect(window.locator('main')).to_be_hidden()
    expect(get('effective')).to_have_attribute('data-mode','codex')
    assert not evaluate('state.automatic')
    evaluate("setWidget({locked:false})")
    expect(widget('takeover')).to_have_attribute('aria-checked','false')
    expect(widget('release')).to_be_visible()
    widget('settings').click()
    assert evaluate('route') == 'settings.llm'
    widget('widget-close').click()
    assert evaluate('route') == 'close'
    click('mode-off')
    expect(get('disable-llm')).to_be_hidden()
    click('restore-off')
    assert evaluate("ops.at(-1).name")=='restoreOff'
    expect(get('effective')).to_have_attribute('data-mode','off')
    click('mode-api')
    click('restore-api')
    click('mode-off')
    click('disable-llm')
    expect(get('effective')).to_have_attribute('data-mode','off')
    click('mode-api')
    click('restore-api')
    get('api-profile').select_option('second')
    click('activate-profile')
    expect(get('effective')).to_contain_text('backup')
    click('configure-api')
    assert evaluate('route') == 'original'
    click('mode-codex')
    click('stop-codex')
    expect(get('state')).to_contain_text('未启动')
    evaluate("update('recovery','需要恢复原配置')")
    click('retry-restore')
    expect(get('recovery')).to_be_hidden()
    click('disable-plugin')
    click('cancel-action')
    assert not evaluate("ops.some(x=>x.name==='disable')")
    click('disable-plugin')
    evaluate("update('automatic',true)")
    expect(get('takeover')).to_have_attribute('aria-checked','true')
    click('confirm-action')
    assert not evaluate("ops.some(x=>x.name==='disable')")
    click('disable-plugin')
    click('confirm-action')
    assert evaluate("ops.at(-1).name") == 'disable'
    assert not errors, errors
    print('PASS API 2 modes, stale reads, failed takeover, effort, workspace, sparse prompts, conflict, widget lock, theme, recovery and disable')

if __name__ == '__main__':
    with sync_playwright() as automation:
        browser = automation.chromium.launch(executable_path=os.getenv('CHROMIUM') or which('chromium'))
        try:
            check_suspended_layout(browser.new_page())
            check_intent(browser.new_page(viewport={'width':980, 'height':870}))
            check(browser.new_page(viewport={'width':980, 'height':870}))
        finally:
            browser.close()
