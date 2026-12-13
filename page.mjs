import { connect, draft, apply, localAddress } from './fdunav.mjs'

const $ = id => document.getElementById(id)
const address = () => $('address').value.trim()
const selected = () => $('model').value
let client, settings, tested, busy = false

function message(text, tone = '') {
  $('message').textContent = text
  $('message').dataset.tone = tone
}

function update() {
  const active = settings?.enabled && localAddress(settings.baseUrl) && !settings.hasApiKey
  const ready = settings?.enabled && !busy
  const matched = tested && tested.address === address() && tested.model === selected()
  const saved = active && settings.baseUrl === address() && settings.model === selected()
  $('refresh').disabled = $('settings').disabled = busy || !client
  $('enableBox').hidden = !settings || settings.enabled
  $('enable').disabled = busy || !settings || settings.enabled
  $('address').disabled = busy || !settings
  $('models').disabled = !ready || !address()
  $('model').disabled = $('test').disabled = !ready || !selected()
  $('keyWarning').hidden = !settings?.hasApiKey
  $('clear').disabled = busy
  $('apply').disabled = !ready || !matched || saved || (settings.hasApiKey && !$('clear').checked)
  $('chat').hidden = !active
  $('chat').disabled = busy
  if (settings) {
    $('state').textContent = !settings.enabled ? 'LLM 已关闭'
      : active ? '已配置 Codex · ' + settings.model : settings.baseUrl ? '正在使用其他模型配置' : 'LLM 已启用，尚未配置'
    document.querySelector('.current').classList.toggle('active', !!active)
  }
}

async function run(label, work) {
  if (busy) return
  busy = true
  update()
  if (label) message(label)
  try { await work() }
  catch (error) {
    const hint = error.message.includes('403') ? '请检查 Codex 账号权限，必要时重新运行 codex login。'
      : /HTTP 5|无法连接|超时/.test(error.message) ? '请检查连接程序窗口及本机地址。' : ''
    message(error.message + hint, 'error')
  }
  finally { busy = false; update() }
}

function reset() {
  tested = null
  $('model').replaceChildren(new Option('等待读取模型', ''))
  $('clear').checked = false
}

function readCurrent() {
  return run('正在读取设置…', async () => {
    settings = await client.llm('get')
    reset()
    $('address').value = localAddress(settings.baseUrl) ? settings.baseUrl : ''
    message(!settings.enabled ? '请先启用 LLM。' : address() ? '已填入保存的本机地址。可以重新读取模型并测试。' : '粘贴地址后，点击「读取模型」。')
  })
}

$('enable').onclick = () => run('正在启用…', async () => {
  settings = await client.llm('setEnabled', true)
  message('LLM 已启用，请读取模型。')
})
$('address').oninput = () => {
  reset()
  message('请粘贴完整的本机地址，然后读取模型。')
  update()
}
$('models').onclick = () => run('正在读取 Codex 模型…', async () => {
  reset()
  const ids = await client.llm('models', draft(settings, address(), 'codex-default'))
  if (!ids.includes('codex-default')) throw new Error('未识别到配套的 Codex 连接程序。请检查地址。')
  const options = ['codex-default', ...ids.filter(id => id !== 'codex-default')]
  $('model').replaceChildren(...options.map(id => new Option(id === 'codex-default' ? 'Codex 默认模型' : id, id)))
  if (settings.baseUrl === address() && ids.includes(settings.model)) $('model').value = settings.model
  message('已读取模型，请选择模型并测试连接。')
})
$('model').onchange = () => {
  tested = null
  message('模型已更改，请重新测试。')
  update()
}
$('test').onclick = () => run('正在等待 Codex 回复…', async () => {
  tested = null
  const options = draft(settings, address(), selected())
  options.connectionTestPrompt = 'Reply with only OK.'
  const { elapsedMs } = await client.llm('test', options)
  tested = { address: address(), model: selected() }
  const current = settings.baseUrl === address() && settings.model === selected() && !settings.hasApiKey
  message('连接成功，耗时 ' + (elapsedMs / 1000).toFixed(1) + ' 秒。' +
    (current ? '当前配置已生效。' : '确认后即可应用。'), 'ok')
})
$('clear').onchange = update
$('apply').onclick = () => run('正在保存…', async () => {
  settings = await apply(client, settings, address(), selected(), $('clear').checked)
  $('clear').checked = false
  message('已应用到 FduNav。请保持本机连接程序运行。', 'ok')
})
$('chat').onclick = () => run('', () => client.navigate('page.chat'))
$('settings').onclick = () => run('', () => client.navigate('settings.llm'))
$('refresh').onclick = readCurrent

if (window.parent === window) {
  message('请在 FduNav 插件管理中安装并启用本插件。', 'error')
} else {
  connect().then(host => { client = host; return readCurrent() })
}
