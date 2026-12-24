import { connect, draft, mergeEdits, activate, apply, codexConfigured, effectiveMode, canRestoreApi, changeService } from './fdunav.mjs'
import { provider, manifest, bridgeKey, folderKey, localAddress } from './profile.mjs'
import { disclosure, icon, makeEditor } from './form.mjs'
import { launchConnector, stopConnector, readHealth, readControl, writeControl, probeHelper, wakeHelper } from './connector.mjs'
import { followAppearance } from './appearance.mjs'

const el = id => document.getElementById(id)
const addressField = el('llm-base-url')
const modelField = el('llm-model')
const toggle = el('llm-enable')
const takeover = el('takeover')
const takeoverKey = 'takeover-v1'
let automatic = true, ownsGlobal = false, applying = false
const clear = el('clear')
const limit = el('llm-response-limit')
const workspace = disclosure('workspace','工作区')
const hint = document.createElement('p')
function folderButton(id, text) {
  const button = document.createElement('button')
  button.id = id
  button.type = 'button'
  button.className = 'secondary-button'
  button.textContent = text
  return button
}
const pick = folderButton('pick','选择文件夹')
const reset = folderButton('reset','恢复自动')
const buttons = document.createElement('div')
buttons.className = 'llm-actions'
buttons.append(pick,reset)
workspace.body.append(hint,buttons)
el('workspace-section').append(workspace.section)
el('mark').src = provider.mark
el('mark').alt = 'ChatGPT'
const favicon = document.createElement('link')
favicon.rel = 'icon'
favicon.href = provider.mark
document.head.append(favicon)
document.title = manifest.name
el('refresh').append(icon('refresh'))
el('llm-api-key').placeholder = provider.authLabel + '，无需填写'
let discard = '', launchNote = '', launchError = false
let client, settings, pair, busy = '', edited = false, manual = false, conflict = false
let health, expiry, checking = false, repeat = false, revision = 0, nextCheck = 0, retries = 0
let closing = false, widgetActive = true, controlDirty = false
let widgetRevision = 0, pendingRestore
let probeId = 0, helperReady = 0, binding = ''
let standbyCheck
const modes = ['api','codex','off']
let preview = '', observed, paused = false, verified = '', preferPair = false
let notice = '', noticeError = false
let readEdits, watcher
const actual = () => conflict ? observed : settings
const effective = () => effectiveMode(actual(),pair,verified)
const panel = () => preview || effective()
const panelKey = () => client.widget ? 'widget-panel-v1' : 'settings-panel-v1'
function rememberPanel() {
  if (client.mobile) return
  // Only remember the tab, never any draft, local endpoint or permission to replace a key.
  const view = {selected:panel(),active:effective()}
  if (ownsGlobal) view.helper = true
  void client.write(panelKey(),view).catch(() => {})
}
const address = () => {
  if (manual) return addressField.value.trim()
  if (!preferPair && !settings?.hasApiKey && localAddress(settings?.baseUrl)) return settings.baseUrl
  return pair?.address ?? ''
}
const managed = () => !manual && pair && address() === pair.address
const bound = () => !conflict && effective() === 'codex' && settings.baseUrl === address()
const sameModel = () => settings?.model === modelField.value ||
  (settings?.model === provider.automaticModel && modelField.value === provider.preferredModel)
const launcher = /Win/.test(navigator.platform) ? 'start.cmd' : 'start.command'
const helper = /Win/.test(navigator.platform) ? 'helper.cmd' : 'helper.command'
const delay = ms => new Promise(resolve => setTimeout(resolve,ms))

function connectionStatus() {
  if (!settings) return ['读取中…']
  if (applying) return ['正在测试模型…']
  if (busy === 'start') return ['启动中…']
  if (busy === 'stop-codex') return ['正在关闭…']
  if (launchError) return ['启动未完成']
  if (conflict) return ['设置已变化','其他页面已更改 LLM 连接。请先保留未保存的内容，再刷新。']
  if (paused && !manual) return ['已关闭','已停止检测 Codex。点击「启动连接」或粘贴本机地址可重新使用。']
  const asleep = client.nativeHelper && managed() && pair.managedByHelper && !settings.enabled &&
    binding && binding !== 'running' && !helperIsReady()
  if (!localAddress(address()) || asleep) {
    if (client.nativeHelper) return ['等待启动',helperIsReady() ? '助手已待命，点击「启动连接」完成配对。' :
      client.nativeHelper.bundled && binding !== 'bound' && binding !== 'running' ?
        '首次连接时，FduNav 会请你授权随插件安装的本机助手。' :
      !client.nativeHelper.bundled && binding === 'unbound' ?
        '此版 FduNav 使用外置助手。首次请点「绑定外置助手」，选择解压包内的 fdunav-codex-helper.cjs。' :
      '点击「启动连接」即可连接本机 Codex。']
    return ['等待启动','首次使用请解压插件包，双击 ' + helper + ' 并保持助手运行。也可双击 ' + launcher + ' 直接启动。']
  }
  if (client.helperLlm && !settings.enabled && managed() && binding && binding !== 'running' && !helperIsReady()) return ['等待启动']
  if (!settings.enabled) return [
    settings.baseUrl === address() ? '已关闭' : managed() ? '已配对' : '待验证',
    client.helperLlm ? '全局 LLM 已关闭。' : '全局 LLM 已关闭。点击「启用」会测试模型并切换连接。'
  ]
  if (health?.until && Date.now() >= health.until) return ['待验证']
  switch (health?.state) {
    case 'mismatch': return ['配对已失效','本机服务已更换会话，请重新启动连接。']
    case 'offline': return ['连接已断开','请确认本机连接程序正在运行，或点击「启动连接」。']
    case 'desktop-offline': return ['桌面端已退出',health.cli === 'checking' ? '正在验证独立 CLI 和模型列表。' :
      health.cli === 'unknown' ? '独立 CLI 状态待确认，页面会自动复查。' : '当前没有可用的 CLI。请重新打开 Codex，页面会自动复查。']
    case 'checking': return ['正在验证模型',health.desktop === 'running' ?
      'Codex 桌面端正在运行，正在读取模型列表。' : '桌面端状态待确认，正在读取模型列表。']
    case 'cli-unknown': return ['模型待确认','正在等待 Codex CLI 返回模型列表，页面会自动复查。']
    case 'unknown': return ['无法确认连接','请检查 Codex 登录状态，稍后刷新。']
    case 'cli-offline': return ['CLI 不可用','请检查 Codex CLI 和 ChatGPT 登录，稍后刷新。']
  }
  if (!health?.models) return ['待验证']
  const active = bound() && settings.model
  if (active && active !== provider.automaticModel && !health.models.includes(active)) {
    return ['模型不可用','当前账号未列出已配置的模型。请选择可用模型，再测试并保存。']
  }
  if (active && (health.failed?.includes(active) ||
      active === provider.automaticModel && health.failed?.includes(provider.preferredModel))) {
    return ['模型请求失败','请检查登录、权限和额度，再点击「测试连接」。']
  }
  if (health.state === 'legacy') return ['旧版连接','已读取模型，旧版连接程序无法确认 Codex 桌面端状态。', !!active]
  if (health.state === 'cli-only') return ['桌面端已退出','仅 CLI 可用。重新打开 Codex 桌面端后会自动检测。', !!active]
  if (health.state === 'desktop-unknown') return ['桌面端状态未知','独立 CLI 可用。', !!active]
  if (client.helperLlm && !active) return ['已配对']
  if (client.helperLlm && ownsGlobal && active) return ['已接管全局 LLM','',true]
  if (!active && settings.hasApiKey && !clear.checked) return ['已配对',
    'Codex 尚未启用。要保留原密钥，请先在原版 LLM 设置中切换到单独的无密钥配置。']
  if (!active) return ['已配对',settings.baseUrl || settings.hasApiKey ?
    '全局 LLM 仍使用原配置。切换会中断正在进行的模型请求。' : '点击「启用」可测试并接入全局 LLM。']
  return ['已连接','',true]
}

function message(text = '', error = false, transient = false) {
  const out = el('message')
  out.dataset.transient = String(transient)
  out.hidden = !text
  out.textContent = text
  out.className = error ? 'account-error' : 'llm-status'
  out.setAttribute('role',error ? 'alert' : 'status')
}
function markEdited() {
  discard = ''
  notice = ''
  edited = true
  message()
  render()
}
function populate() {
  edited = false
  clear.checked = false
  readEdits = undefined
}
function showEditor() {
  const open = new Set([...el('prompts').querySelectorAll('[aria-expanded=true]')].map(item=>item.id))
  readEdits = makeEditor(el('prompts'), limit, settings, markEdited, open)
}
function setModels(ids, keep = '', preserve = false) {
  const choices = provider.choices(ids)
  const selected = preserve || choices.includes(keep) ? keep : provider.initial(choices,settings,address())
  const options = choices.map(id=>new Option(provider.label(id),id))
  if (selected && !choices.includes(selected)) {
    const option = new Option(provider.label(selected) + '（不可用）',selected)
    option.disabled = true
    options.unshift(option)
  }
  modelField.replaceChildren(new Option('请选择模型',''), ...options)
  modelField.value = selected
  if (!selected) message('当前账号未列出 ' + provider.label(provider.preferredModel) + '，请手动选择可用模型。', true)
}

function renderModes(warning) {
  const current = actual()
  const active = effective()
  const selected = panel()
  if (settings && selected === 'codex' && !readEdits) showEditor()
  for (const mode of modes) {
    const button = el('mode-' + mode)
    button.hidden = mode === 'codex' && !!client?.mobile
    button.disabled = button.hidden || !settings || !!busy
    button.setAttribute('aria-pressed',String(!!settings && mode === selected))
    el('panel-' + mode).hidden = !settings || mode !== selected
  }
  const summary = el('effective')
  if (current) {
    const description = active === 'codex' ? 'Codex' : !current.baseUrl ? '尚未配置接口' :
      current.hasApiKey ? '自有 API' : '自定义接口'
    const viewing = selected === active ? '' :
      ({api:'API 设置',codex:'Codex 设置',off:'关闭选项'})[selected] + ' · '
    summary.dataset.mode = active
    summary.textContent = client?.helperLlm ? (active === 'off' ? '全局 LLM 已关闭' :
      '当前全局模型 · ' + description + (current.model ? ' · ' + provider.label(current.model) : '')) :
      viewing + (active === 'off' ? '全局 LLM 已关闭' :
        '全局生效中 · ' + description + (current.model ? ' · ' + provider.label(current.model) : ''))
  }
  const alerts = el('mode-notice')
  alerts.textContent = (selected !== 'codex' && warning) || notice || ''
  alerts.hidden = !alerts.textContent
  alerts.setAttribute('role',noticeError ? 'alert' : 'status')
  if (!current) return
  const saved = !codexConfigured(current,pair,verified) && current.baseUrl && current.model
  el('api-model').textContent = saved || (ownsGlobal ? '原配置已保留' : '尚未配置')
  el('api-key-state').textContent = ownsGlobal ? '未改动' : current.hasApiKey ? '已保存' : '未保存'
  el('return-previous').hidden = !ownsGlobal
  el('return-previous').disabled = !!busy
  el('configure-api').disabled = !!busy || !client
  el('configure-api').textContent = client.widget ? '前往主窗口配置' :
    discard === 'original' && !client.showOriginal ? '前往插件管理' : '打开原版设置'
  el('restore-api').hidden = !canRestoreApi(current,pair,verified)
  el('restore-api').disabled = !!busy
  el('off-heading').textContent = current.enabled ? '关闭全局 LLM' : '全局 LLM 已关闭'
  el('off-note').textContent = current.enabled ?
    '关闭后会中断当前模型请求，聊天、摘要和日报将停止调用模型。已存配置和密钥会保留。' :
    client.mobile ? '聊天、摘要和日报不会调用模型。可在「使用自己的 API Key」中配置并启用服务。' :
    '聊天、摘要和日报不会调用模型。选择上方的 API Key 或 Codex 可配置并启用服务。'
  el('disable-llm').hidden = !current.enabled
  el('disable-llm').disabled = !!busy
}

function renderTakeover(running,available,chosen) {
  const supported = !!client?.helperLlm
  el('global-option').hidden = !supported
  el('legacy-enable').hidden = supported
  if (!supported) return
  takeover.setAttribute('aria-checked',String(automatic))
  takeover.disabled = !!busy || !settings || conflict
  el('takeover-note').textContent = ownsGlobal ?
    '聊天、摘要和日报正在使用 Codex。关闭接管即可恢复原配置。' :
    !automatic ? '仅连接 Codex，不改变全局模型。' :
    '测试成功后，聊天、摘要和日报将使用 Codex 并发送至 OpenAI。原配置和密钥会保留。'
  el('stop-codex').textContent = '停止连接'
  const canSwitch = automatic && !ownsGlobal && !manual
  el('start').disabled = !!busy || !settings || conflict || (running && (!canSwitch || !chosen))
  el('start').textContent = applying ? '正在测试…' : busy === 'start' ? '启动中…' :
    running ? canSwitch ? '测试并接管' : ownsGlobal ? '已接管' : '已启动' : canSwitch ? '启动并接管' : '启动连接'
  el('save').hidden = !ownsGlobal
  el('save').disabled = !ownsGlobal || !available || !chosen || !bound()
  el('privacy').textContent = ownsGlobal ? '保存会更新当前 Codex 配置。' :
    '测试连接只发送测试提示词，不会切换全局模型。'
}

function render() {
  const available = !!settings && !busy && !conflict && (!paused || manual)
  const stale = managed() && pair.managedByHelper && (health?.state === 'offline' ||
    health?.state === 'mismatch' || (client?.nativeHelper && binding && binding !== 'running' &&
    !helperIsReady() && (!settings.enabled || launchError)))
  const paired = !stale && localAddress(address())
  const [status,note,usable] = connectionStatus()
  const ready = status === '已连接' || status === '已接管全局 LLM'
  const chosen = !!modelField.value && !modelField.selectedOptions[0]?.disabled
  const valid = paired && chosen && (!settings?.hasApiKey || clear.checked)
  const dir = paired && managed() && pair.workspace
  el('state').textContent = provider.name + ' · ' + status
  el('state').dataset.online = String(ready)
  const info = el('connection-note')
  const fallback = discard === 'original' && !client?.showOriginal
  const settingsLabel = client?.widget ? '主窗口 LLM 设置' : fallback ? '打开插件管理' : '原版 LLM 设置'
  el('settings').textContent = settingsLabel
  const leave = discard === 'original' ? settingsLabel : discard === 'refresh' ? '刷新连接' :
    discard === 'widget-close' ? '关闭窗口' : el(discard)?.textContent
  let warning = discard && edited ? '当前有未保存的修改。再次点击「' + leave + '」将放弃修改。' : ''
  if (fallback) warning += '当前版本不支持直接切换。请在插件管理中暂时停用「Codex 连接」，再打开设置 → LLM。'
  if (client?.widget) {
    const status = el('widget-status')
    status.textContent = !widgetActive ? '窗口已隐藏或锁定，请从托盘的「桌面组件」显示并解锁。' :
      discard === 'widget-close' ? warning : ''
    status.hidden = !status.textContent
    el('widget-close').disabled = !!busy || !widgetActive
    if (discard === 'widget-close') warning = ''
  }
  renderModes(warning)
  info.textContent = warning || launchNote || note || ''
  info.hidden = !info.textContent
  info.setAttribute('role',launchError && !discard ? 'alert' : 'status')
  const running = health?.state !== 'legacy' && (health?.models || health?.cli === 'checking') && Date.now() < health.until
  el('start').disabled = !!busy || !client || !settings || !!running
  el('start').textContent = busy === 'start' ? '启动中…' : running ? '已启动' : '启动连接'
  el('bind-external').hidden = !client?.nativeHelper || client.nativeHelper.bundled ||
    binding !== 'unbound' || helperIsReady() || !!running || !!busy
  el('bind-external').disabled = !!busy
  el('stop-codex').hidden = paused || !((pair && !stale) || effective() === 'codex' || health?.models)
  el('stop-codex').disabled = !!busy || conflict
  el('form').setAttribute('aria-busy',String(!!busy))
  el('refresh').disabled = el('settings').disabled = !!busy || !client
  el('chat').disabled = !available || !usable || !sameModel() || edited
  addressField.disabled = !settings || !!busy
  // Match the host's disabled fieldset unless pairing still requires a choice or consent.
  el('fields').disabled = !settings || !!busy || (paused && !manual) || (!settings.enabled && !!managed() && !settings.hasApiKey &&
    !!provider.initial(pair.models,settings,address()) && !manual && !edited && chosen)
  toggle.setAttribute('aria-checked', String(!!bound()))
  toggle.disabled = !available || (!bound() && !valid)
  toggle.title = bound() ? '关闭全局 LLM' : '测试并启用 ' + provider.name
  el('keyWarning').hidden = !!client?.helperLlm || !settings?.hasApiKey || !paired
  el('models').disabled = !available || !paired || !settings.enabled
  el('models').textContent = busy === 'models' ? '获取中…' : '获取模型'
  el('test').disabled = !available || !paired || !chosen || !settings.enabled
  el('test').textContent = busy === 'test' ? '测试中…' : '测试连接'
  el('save').disabled = !available || !valid
  el('save').textContent = busy === 'save' ? '保存中…' : bound() ? '保存' : '测试并启用 Codex'
  el('workspace-section').hidden = !dir
  workspace.title.textContent = '工作区 · ' + (dir?.name || '自动')
  pick.disabled = !available || !dir || !settings.enabled
  reset.disabled = pick.disabled || !(dir?.name || dir?.missing)
  hint.textContent = !settings?.enabled ? '启用后可选择本机文件夹。' :
    (dir?.missing ? '原目录已失效，已回到临时目录。' : '') +
    '默认使用临时目录。更改会影响后续只读会话，不会自动导入文件。'
  el('privacy').textContent = !paired ? '启动后自动配对，无需填写密钥或指定工作区。' :
    ready ? '聊天、通知摘要、日报和已授权插件共用此连接。模型请求会发送至 ' + provider.recipient + '。' :
      '启用或保存会测试并切换全局 LLM，使用少量额度。聊天、邮件和通知等内容可能发送至 ' + provider.recipient + '。'
  renderTakeover(running,available,chosen)
}

async function run(action, work) {
  if (busy || closing || !widgetActive) return
  revision++
  discard = launchNote = ''
  notice = ''
  noticeError = false
  launchError = false
  if (action === 'refresh' || action === 'start') resetHealth()
  busy = action
  message()
  render()
  try {
    if (action === 'navigate' || action === 'refresh' || action === 'close') await work()
    else await client.exclusive(work)
  }
  catch (error) {
    if (!widgetActive && error.restore) pendingRestore = error.restore
    if (['refresh','restore','restore-api','disable-llm','stop-codex','navigate','close','takeover'].includes(action) || !settings ||
        error.message?.includes('另一窗口')) {
      notice = error.message || '操作失败，请刷新后重试。'
      noticeError = true
      return
    }
    if (action === 'start') {
      launchNote = error.message
      launchError = true
      return
    }
    if (['test','models','save'].includes(action)) resetHealth()
    if (provider.recognize(error.models)) setModels(error.models)
    const text = error.message || '操作失败，请重试。'
    const advice = /HTTP 5|无法连接|超时/.test(text) ? '请检查同包连接程序是否正在运行。' :
      /403|401/.test(text) ? '请检查' + provider.authLabel + '和模型权限。' : ''
    message(text + advice,true)
  } finally {
    busy = ''
    render()
    if (action === 'refresh') void checkHelper()
    if (!client.mobile && action !== 'navigate' && action !== 'close' && !launchError &&
        (action !== 'refresh' || panel() === 'codex')) void observe(true)
  }
}

async function probe(action, inputs = {}) {
  const data = draft(mergeEdits(settings,settings,inputs),address(),modelField.value || provider.preferredModel)
  const result = await client.llm(action,data)
  if (action === 'models' && !provider.recognize(result)) throw Error('未识别到配套的连接程序。')
  return result
}

function sameConnection(next) {
  return settings && ['enabled','baseUrl','model','hasApiKey'].every(key => settings[key] === next[key])
}

function adopt(next, nextPair, overwrite = false) {
  const keep = !overwrite && (edited || manual || clear.checked)
  const sameAddress = address() === nextPair?.address
  observed = next
  conflict = keep && !sameConnection(next)
  if (!keep) {
    settings = next
    manual = false
    addressField.value = ''
    populate()
  } else if (!sameAddress || pair?.session !== nextPair?.session || busy === 'start') clear.checked = false
  pair = nextPair
  if (client.mobile) return
  addressField.placeholder = address() ? '本机配对地址已隐藏' : '启动连接或粘贴本机地址'
  if (keep && manual) return
  const savedHere = settings.baseUrl === address() && settings.model
  setModels(pair?.models ?? [provider.preferredModel,savedHere].filter(Boolean),keep ? modelField.value : '',!!keep)
}

function refresh() {
  return run('refresh', async () => {
    if (client.mobile) return adopt(await client.llm('get'),null,true)
    const [next,info,view,takeoverState] = await Promise.all([
      client.llm('get'),client.read(bridgeKey),settings ? null : client.read(panelKey()).catch(() => null),readTakeover()
    ])
    const control = await readControl(client,next.baseUrl)
    adoptTakeover(takeoverState)
    paused = control.paused
    controlDirty = false
    verified = control.verified
    adopt(next,provider.parsePair(info),true)
    if (client.helperLlm && view?.helper === true && view.selected === 'codex') preview = 'codex'
    else if (view?.active === effective() && modes.includes(view.selected)) {
      preview = view.selected === view.active ? '' : view.selected
    }
  })
}

async function readTakeover() {
  if (!client.helperLlm) return
  const [active,preference] = await Promise.all([client.helperLlm.status(),client.read(takeoverKey)])
  return {ownsGlobal:active === true,automatic:active === true || preference == null || preference === true}
}

function adoptTakeover(next) {
  if (!next || (ownsGlobal === next.ownsGlobal && automatic === next.automatic)) return false
  ownsGlobal = next.ownsGlobal
  automatic = next.automatic
  return true
}

async function restoreGlobal() {
  await client.helperLlm.restore()
  ownsGlobal = false
  const latest = await client.llm('get')
  adopt(latest,pair,true)
  rememberPanel()
  return latest
}

function setTakeover(enabled,back = false) {
  if (!client.helperLlm || !mayLeave('takeover')) return
  return run('takeover', async () => {
    if (!enabled && await client.helperLlm.status()) {
      preview = back ? '' : 'codex'
      await restoreGlobal()
      notice = '已恢复接管前的全局配置。'
    }
    await client.write(takeoverKey,enabled)
    automatic = enabled
    if (enabled && !ownsGlobal && !paused && managed() && pair.managedByHelper) {
      const helper = await client.nativeHelper.status()
      if (helper?.ok && helper.status === 'running') await startSession(false)
    }
  })
}
takeover.onclick = () => setTakeover(!automatic)
el('return-previous').onclick = () => setTakeover(false,true)

async function persistControl() {
  try {
    await writeControl(client,paused,verified)
    controlDirty = false
  }
  catch {
    controlDirty = true
    notice = '无法保存本机连接偏好。重新进入此页后请核对状态。'
    noticeError = true
  }
}

function helperIsReady() {
  const age = Date.now() - helperReady
  return helperReady > 0 && age >= 0 && age < 15000
}

async function checkHelper() {
  const token = ++probeId
  standbyCheck = undefined
  const valid = () => token === probeId && !paused && !closing && widgetActive && !document.hidden && panel() === 'codex'
  if (!client.nativeHelper || !valid() || helperIsReady()) return
  helperReady = 0
  try {
    if (await client.editing() || !valid()) return
    void client.nativeHelper.status().then(reply => {
      if (valid() && reply?.ok === true) {
        binding = reply.status
        render()
      }
    }).catch(() => {})
    standbyCheck = probeHelper(client,valid)
    if (await standbyCheck && valid()) {
      helperReady = Date.now()
      render()
    }
  } catch {}
  finally {
    if (token === probeId) standbyCheck = undefined
  }
}

for (const mode of modes) {
  el('mode-' + mode).onclick = () => {
    if (busy || mode === panel()) return
    revision++
    preview = mode
    rememberPanel()
    discard = launchNote = notice = ''
    launchError = noticeError = clear.checked = false
    resetHealth()
    render()
    void checkHelper()
    if (mode === 'codex') void observe(true)
  }
}

function changeMode(action, control = action) {
  if (!mayLeave(control)) return
  return run(action,async () => {
    resetHealth()
    const original = actual()
    const known = codexConfigured(original,pair,verified)
    const target = managed() ? pair : null
    const next = action === 'stop-codex' && client.helperLlm && await client.helperLlm.status() ?
      await restoreGlobal() : await changeService(client,original,action,pair,verified)
    if (client.helperLlm) adoptTakeover(await readTakeover())
    if (known) verified = original.baseUrl
    preview = control === 'llm-enable' ? 'codex' : ''
    preferPair = false
    adopt(next,pair,true)
    rememberPanel()
    if (action !== 'stop-codex') {
      if (known && !pair) await persistControl()
      return
    }
    paused = true
    helperReady = 0
    probeId++
    await persistControl()
    const message = effective() === 'api' ? '已停止检测 Codex，原 API 配置仍在使用。' : '已停止检测 Codex，全局 LLM 已关闭。'
    try {
      await stopConnector(client,target)
      if (!noticeError) notice = message + '本机助手已停止连接程序。'
    } catch (error) {
      notice = (noticeError ? notice : '') + message + error.message
    }
  })
}
for (const action of ['restore-api','disable-llm','stop-codex']) {
  el(action).onclick = () => changeMode(action)
}

el('start').onclick = () => startConnection(false)
el('bind-external').onclick = () => startConnection(true)
function startConnection(external) {
  return run('start', () => startSession(external))
}

async function startSession(external) {
  const native = client.nativeHelper
  const take = !!client.helperLlm && automatic && !manual && !external
  const valid = () => !closing && widgetActive && (busy === 'start' || busy === 'takeover')
  let ready = helperIsReady()
  if (native && !native.bundled && !external && !ready) {
    const state = await native.status().catch(() => null)
    binding = state?.ok ? state.status : ''
    if (binding === 'unbound') {
      launchNote = '正在联系已安装的本机助手…'
      render()
      const current = standbyCheck
      ready = await (current || probeHelper(client,valid))
      if (!ready && valid()) throw Error('本机助手未响应。请点「绑定外置助手」选择同版本的 fdunav-codex-helper.cjs，或按插件文档手动启动。')
    }
  }
  if (!valid()) return
  probeId++
  standbyCheck = undefined
  helperReady = 0
  if (native && (take || !ready) && (native.bundled || external || binding === 'bound' || binding === 'running')) {
    launchNote = '正在通过 FduNav 唤醒助手…'
    render()
    await wakeHelper(client,valid,() => {
      launchNote = '正在等待助手确认就绪…'
      render()
    })
  }
  launchNote = '正在联系本机助手…'
  render()
  const nextPair = await launchConnector(client,helper,() => {
    launchNote = '正在启动连接程序并检查模型…'
    render()
  })
  helperReady = Date.now()
  if (native?.bundled) binding = 'running'
  const latest = await client.llm('get').catch(() => { throw Error('无法读取 LLM 设置，请刷新。') })
  if (codexConfigured(latest,pair,verified)) verified = latest.baseUrl
  preferPair = true
  if (paused) {
    paused = false
    await persistControl()
  }
  adopt(latest,nextPair)
  launchNote = manual ? '已收到新配对。当前手动地址未变，清空地址即可使用自动配对。' : ''
  if (!take || !valid()) return
  try {
    const model = modelField.value
    if (conflict || !nextPair.managedByHelper || !nextPair.models.includes(model)) {
      throw Error('请确认当前设置并选择可用的模型。')
    }
    applying = true
    launchNote = '正在测试 ' + provider.label(model) + '，通过后自动接管全局 LLM…'
    render()
    const current = provider.parsePair(await client.read(bridgeKey))
    if (!valid() || document.hidden || current?.session !== nextPair.session || current.address !== nextPair.address ||
        await client.read(takeoverKey) === false) throw Error('配对或接管偏好已变化。')
    if (!await client.helperLlm.activate(current.address,model)) throw Error('未能切换配置。')
    ownsGlobal = true
    verified = current.address
    preferPair = false
    await persistControl()
    adopt(await client.llm('get'),current,true)
    rememberPanel()
    launchNote = ''
  } catch (error) {
    launchNote = ''
    notice = '已配对，未接管全局 LLM。' + error.message
    noticeError = true
  } finally {
    applying = false
  }
}

async function save() {
  if (client.helperLlm && (!ownsGlobal || !bound() || settings.hasApiKey)) return
  if (!el('form').reportValidity()) return
  const current = widgetRevision
  function check() {
    if (current !== widgetRevision) throw Error('窗口已隐藏或锁定，未保存本次设置。')
  }
  return run('save', async () => {
    check()
    const url = address()
    const model = modelField.value
    const edits = readEdits()
    const unchangedConnection = bound() && model === settings.model
    if (!unchangedConnection) resetHealth()
    settings = unchangedConnection
      ? await apply(client,settings,url,model,clear.checked,edits,check)
      : await activate(client,settings,url,model,clear.checked,text=>message(text),edits,provider,check)
    if (!unchangedConnection) {
      verified = url
      paused = preferPair = false
      await persistControl()
    }
    populate()
    rememberPanel()
    message(unchangedConnection ? '已保存。' : '已保存全局模型 ' + provider.label(settings.model) + '。')
  })
}
toggle.onclick = () => {
  if (!bound()) return save()
  return changeMode('disable-llm','llm-enable')
}
// FduNav embeds plugin pages without allow-forms. Use the SDK for all writes.
el('save').onclick = save
el('form').onkeydown = event => {
  if (event.key !== 'Enter' || event.isComposing || (event.target !== addressField && event.target !== limit)) return
  event.preventDefault()
  if (!event.repeat && bound() && sameModel() && !el('save').matches(':disabled')) void save()
}
el('models').onclick = () => run('models',async () => {
  const list = await probe('models')
  setModels(list,modelField.value)
  if (modelField.value) message('已获取模型。')
})
el('test').onclick = () => run('test',async () => {
  const result = await probe('test', readEdits())
  message('本次测试成功 · ' + result.elapsedMs + ' ms',false,true)
})
addressField.oninput = () => {
  manual = !!addressField.value
  revision++
  resetHealth()
  launchNote = ''
  launchError = false
  clear.checked = false
  markEdited()
  setModels(managed() ? pair.models : [provider.preferredModel])
  render()
}
modelField.onchange = markEdited
clear.onchange = () => { discard = ''; render() }
function mayLeave(action) {
  if (!edited || discard === action) return true
  discard = action
  render()
  return false
}
el('configure-api').onclick = el('settings').onclick = () => {
  if (client.widget) return run('navigate',async () => {
    await client.navigate('settings.llm')
    notice = '请在主窗口切换到「原版 LLM 设置」编辑 API 配置。若主题接管设置页，请使用主题中的 LLM 设置。'
  })
  if (!client.showOriginal) {
    if (discard === 'original') return run('navigate',()=>client.navigate('settings.plugins'))
    discard = 'original'
    render()
    return
  }
  if (!mayLeave('original')) return
  return run('navigate',async () => {
    await client.showOriginal()
    closing = true
    revision++
    clearInterval(watcher)
    clearTimeout(expiry)
  })
}
el('chat').onclick = () => {
  if (connectionStatus()[2]) void run('navigate',()=>client.navigate(provider.navigation.chat))
}
el('refresh').onclick = () => {
  if (mayLeave('refresh')) void refresh()
}

// The native chooser accepts only a fresh nonce and pick/reset. Never transmit a caller-supplied path.
async function folder(action) {
  if (!managed() || !pair.workspace) return
  const nonce = crypto.randomUUID()
  message(action === 'pick' ? '请在系统窗口选择文件夹…' : '正在恢复自动工作区…')
  await client.write(folderKey, { nonce, session:pair.session, time:Date.now(), action })
  try {
    let failure
    void probe('models').catch(error=>{ failure = error })
    const started = Date.now()
    while (Date.now() - started < 100000) {
      await delay(350)
      const reply = await client.read(folderKey)
      if (reply?.nonce === nonce && !reply.action) {
        if (reply.error) throw Error(reply.error)
        pair.workspace = reply.workspace
        message(reply.cancelled ? '已取消，工作区保持不变。' : '工作区已保存，下次请求生效。')
        return
      }
      if (failure && Date.now() - started > 2000) throw failure
    }
    throw Error('选择超时，请确认连接程序正在运行。')
  } finally {
    const item = await client.read(folderKey).catch(()=>null)
    if (item?.nonce === nonce && item.action) await client.write(folderKey,null)
  }
}
pick.onclick = () => run('folder',()=>folder('pick'))
reset.onclick = () => run('folder',()=>folder('reset'))

function resetHealth() {
  clearTimeout(expiry)
  health = null
  nextCheck = retries = 0
}

function displayHealth(result, started) {
  clearTimeout(expiry)
  const now = Date.now()
  if ((result.models || result.cli) && result.state !== 'legacy' && (now < started || now - started >= 6000)) {
    result = {state:'busy'}
  }
  health = result
  if (result.models || result.cli) {
    retries = 0
    nextCheck = result.state === 'legacy' ? now + 30000 : 0
    result.until = result.state === 'legacy' ? nextCheck : started + 6000
    expiry = setTimeout(() => {
      health = null
      if (el('message').dataset.transient === 'true') message()
      render()
    },result.until - now)
  } else if (['desktop-offline','cli-offline','busy'].includes(result.state)) {
    nextCheck = retries = 0
  } else {
    nextCheck = now + Math.min(60000,8000 * 2 ** retries)
    retries = Math.min(3,retries + 1)
  }
  if (result.models) {
    const current = [...modelField.options].slice(1)
    if (current.length !== result.models.length || current.some((item,i) => item.disabled || item.value !== result.models[i])) {
      setModels(result.models,edited ? modelField.value : '',edited)
    }
  } else if (el('message').dataset.transient === 'true') message()
  render()
}

async function observe(force = false) {
  if (!client || !settings || busy || closing || document.hidden || !widgetActive) return
  if (checking) {
    repeat ||= force
    return
  }
  const current = revision
  checking = true
  const valid = () => current === revision && !document.hidden && !closing && widgetActive
  try {
    if (await client.editing() || !valid()) return
    const next = await client.llm('get')
    if (!valid()) return
    if (client.mobile) {
      if (!sameConnection(next)) {
        adopt(next,null,true)
        render()
      }
      return
    }
    if (client.helperLlm) {
      const takeoverState = await readTakeover()
      if (!valid()) return
      if (adoptTakeover(takeoverState)) render()
    }
    if (!force && panel() !== 'codex' && sameConnection(next) && !conflict) return
    const [info,control] = await Promise.all([client.read(bridgeKey),readControl(client,next.baseUrl)])
    if (!valid()) return
    const incoming = provider.parsePair(info)
    const changed = incoming?.session !== pair?.session || incoming?.address !== pair?.address ||
      incoming?.managedByHelper !== pair?.managedByHelper || (!controlDirty && paused !== control.paused)
    if (!controlDirty) {
      paused = control.paused
      if (control.verified || verified !== next.baseUrl) verified = control.verified
    }
    if (changed || !sameConnection(next) || conflict ||
        (!edited && !manual && !clear.checked && JSON.stringify(next) !== JSON.stringify(settings))) {
      resetHealth()
      if (changed) {
        launchNote = ''
        launchError = false
      }
      adopt(next,incoming)
      render()
    } else if (incoming && JSON.stringify(incoming.workspace) !== JSON.stringify(pair?.workspace)) {
      pair.workspace = incoming.workspace
      render()
    }
    if (panel() !== 'codex' || paused || !next.enabled || conflict || launchError || !localAddress(address()) ||
        (manual && !bound()) || (!force && Date.now() < nextCheck)) return
    const started = Date.now()
    const url = address()
    const result = await readHealth(client,next,url,managed() ? pair.session : undefined,valid)
    if (valid()) {
      if (result.models && next.baseUrl === url && !next.hasApiKey) verified = url
      displayHealth(result,started)
    }
  } catch {
    if (valid()) displayHealth({state:'unknown'},Date.now())
  } finally {
    checking = false
    if (repeat) {
      repeat = false
      void observe(true)
    }
  }
}

let resumed = 0
function resume(event) {
  if (event.type === 'focus' && Date.now() - resumed < 500) return
  resumed = Date.now()
  revision++
  resetHealth()
  render()
  if (!document.hidden) void observe(true)
}
document.addEventListener('visibilitychange',resume)
window.addEventListener('pageshow',resume)
window.addEventListener('focus',resume)
if (window.parent === window) message('请在 FduNav 中打开插件。',true)
else connect().then(host => {
  client = host
  if (host.mobile) document.body.classList.add('mobile')
  else watcher = setInterval(observe,3000)
  if (!host.widget) {
    followAppearance(host.mobile ? manifest.id : undefined)
    return refresh()
  }
  document.body.classList.add('widget')
  el('widget-titlebar').hidden = false
  const main = document.querySelector('main')
  const title = el('widget-drag')
  function drag() {
    if (!widgetActive || closing) return
    const {x,y,width,height} = title.getBoundingClientRect()
    if (width && height) void host.widget.drag({x,y,width,height}).catch(() => {})
  }
  el('widget-close').onclick = () => {
    if (mayLeave('widget-close')) void run('close',host.widget.close)
  }
  host.widget.onState(state => {
    widgetActive = state.visible && !state.locked
    if (!widgetActive) {
      widgetRevision++
      clear.checked = false
    }
    main.inert = !widgetActive
    revision++
    resetHealth()
    render()
    if (!widgetActive) return
    drag()
    if (pendingRestore) {
      const restore = pendingRestore
      pendingRestore = undefined
      void run('restore',async () => {
        try {
          await restore()
        } catch (error) {
          if (!widgetActive) pendingRestore = restore
          throw error
        }
        notice = '上次连接未完成，全局 LLM 已恢复关闭。'
      })
    } else if (!settings) void refresh()
    else void observe(true)
  })
  new ResizeObserver(drag).observe(title)
})
