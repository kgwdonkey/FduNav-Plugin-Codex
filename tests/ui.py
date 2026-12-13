"""Offline UI check using Playwright and chromium. No live provider or network."""
from pathlib import Path
from shutil import which
from tempfile import gettempdir
from zipfile import ZipFile
from playwright.sync_api import sync_playwright, expect

plugin = Path(__file__).resolve().parents[1]
address = 'http://127.0.0.1:46357/' + 'b' * 32 + '/v1'
app = """<!doctype html><meta charset="utf-8">
<style>*{margin:0;border:none}iframe{display:block;width:100vw;height:100vh}</style>
<iframe sandbox="allow-scripts allow-same-origin" src="/index.html"></iframe>
<script>
const iframe = document.querySelector('iframe')
let settings = {enabled:false, hasApiKey:true, baseUrl:'https://example.invalid', model:'legacy',
  chatPrompt:'保留提示词', connectionTestPrompt:'保留测试词', responseLimitMiB:16}
window.calls = []
window.route = ''
iframe.onload = () => {
  const channel = new MessageChannel()
  channel.port1.onmessage = ({data:r}) => {
    if(r.type !== 'request') return
    const [method, args] = r.args
    let value
    if (r.method==='navigate') window.route = method
    else {
      const [input] = args
      calls.push({method, input})
      switch(method){
        case 'llm.get': value=settings; break
        case 'llm.setEnabled': settings.enabled=input;value=settings;break
        case 'llm.models':value=['codex-default','other-model'];break
        case 'llm.test':value={elapsedMs:535};break
        case 'llm.save':settings={...input, hasApiKey:false, enabled:true};value=settings;break
        default:throw new Error(method)
      }
    }
    channel.port1.postMessage({type:'result',id:r.id,ok:true,value:{ok:true,data:value}})
  }
  iframe.contentWindow.postMessage({type:'fdunav:connect',apiVersion:1,pluginId:'local.fdunav.codex',
    surface:'plugin.connect'},'*',[channel.port2])
}
</script>"""

with sync_playwright() as playwright, ZipFile(plugin / 'package.zip') as package:
    browser = playwright.chromium.launch(executable_path=which('chromium'), headless=True)
    page = browser.new_page(viewport={'width': 960, 'height': 900})
    page.set_default_timeout(3500)
    failures = []
    page.on('pageerror', lambda err: failures.append(str(err)))

    def serve(route):
        url = route.request.url
        assert url.startswith('https://local.fdunav.codex/')
        path = url.split('/')[-1]
        if not path:
            return route.fulfill(content_type='text/html', body=app)
        if path not in package.namelist():
            return route.fulfill(status=404)
        mime = {'html':'text/html', 'css':'text/css', 'mjs':'text/javascript'}[path.split('.')[-1]]
        text = package.read(path).decode()
        if path == 'fdunav.mjs':
            # Chromium does not have Electron's fdunav-plugin scheme. Only adapt the scheme check.
            assert text.count("'fdunav-plugin:'") == 1
            text = text.replace("'fdunav-plugin:'", "'https:'")
        return route.fulfill(content_type=mime+';charset=utf-8', body=text, headers={
            'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'"
        })

    page.route('**/*', serve)
    page.goto('https://local.fdunav.codex/')
    frame = page.frames[-1]
    get = lambda name: frame.locator('#'+name)
    expect(get('enable')).to_be_enabled()
    expect(get('apply')).to_be_disabled()
    get('enable').click()
    get('address').fill('https://example.invalid')
    get('models').click()
    expect(get('message')).to_contain_text('完整本机地址')
    get('address').fill(address)
    get('models').click()
    expect(get('model')).to_be_enabled()
    get('test').click()
    expect(get('message')).to_contain_text('连接成功')
    expect(get('apply')).to_be_disabled()
    get('clear').check()
    expect(get('apply')).to_be_enabled()
    get('model').select_option('other-model')
    expect(get('apply')).to_be_disabled()
    get('test').click()
    expect(get('apply')).to_be_enabled()
    get('apply').click()
    expect(get('chat')).to_be_visible()
    get('chat').click()
    page.wait_for_function("window.route==='page.chat'")
    calls = page.evaluate('window.calls')
    saved = calls[-1]['input']
    assert calls[-1]['method']=='llm.save' and saved['apiKey']=='' and saved['clearApiKey']
    assert saved["model"]=="other-model" and saved["chatPrompt"]=="保留提示词", saved
    assert saved['connectionTestPrompt']=='保留测试词'
    assert all(r['input']['apiKey']=='' and r['input']['clearApiKey']
               for r in calls if r['method'] in ('llm.test','llm.models'))
    for width, mode in [(960,'light'), (380,'dark'), (320,'light')]:
        page.set_viewport_size({'width':width,'height':900})
        page.emulate_media(color_scheme=mode)
        assert frame.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), width
        page.screenshot(path=str(Path(gettempdir())/f'fdunav-ui-{width}.png'))
    assert not failures, failures
    print('UI interactions, consent, settings, navigation and 3 window widths passed.')
    browser.close()
