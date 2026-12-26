import { connect } from './fdunav.mjs'
import { createSession } from './ui-session.mjs'
import { modelLabel } from './profile.mjs'
import { selectedEffort } from './effort.mjs'
import { disclosure, icon, makeEditor } from './form.mjs'
import { followAppearance } from './appearance.mjs'

const el = id => document.getElementById(id)
const main = document.querySelector('main')
const modes = ['api', 'codex', 'off']
const menus = new WeakMap()
const model = el('llm-model')
const profile = el('api-profile')
const effort = el('llm-effort')
const dialog = el('confirm')
const workspace = disclosure('workspace', '工作区')
const levels = new Map(Object.entries({
  none: '无', minimal: '最低', low: '低', medium: '中', high: '高',
  xhigh: '很高', max: '极高', ultra: '超高', persistent: '持续'
}))

function publicText(value) {
  return String(value ?? '').replace(/https?:\/\/[^\s]+|\b(?:sk-[A-Za-z0-9_-]{8,}|[0-9a-f]{32,})\b/gi, '（已隐藏）')
}

function text(id, value, error = false) {
  const node = el(id)
  node.hidden = !value
  node.textContent = publicText(value)
  node.setAttribute('role', error ? 'alert' : 'status')
}

function options(select, entries, selected) {
  const signature = JSON.stringify(entries)
  if (menus.get(select) !== signature) {
    select.replaceChildren(...entries.map(([id, label, disabled]) => {
      const item = new Option(publicText(label), id)
      item.disabled = !!disabled
      return item
    }))
    menus.set(select, signature)
  }
  select.value = selected
}

function setupWorkspace() {
  const actions = document.createElement('div')
  actions.className = 'llm-actions'
  for (const [id, label] of [['pick', '选择文件夹'], ['reset', '恢复自动']]) {
    const button = document.createElement('button')
    button.id = id
    button.type = 'button'
    button.className = 'secondary-button'
    button.textContent = label
    actions.append(button)
  }
  const status = document.createElement('p')
  status.id = 'workspace-status'
  workspace.body.append(status, actions)
  el('workspace-section').append(workspace.section)
}

function effective(snapshot) {
  return !snapshot.settings.enabled ? 'off' : snapshot.ownsGlobal ? 'codex' : 'api'
}

function editorKey(snapshot) {
  return JSON.stringify([snapshot.activeProfileId, snapshot.ownsGlobal, snapshot.settings])
}

function mount(client) {
  setupWorkspace()
  const panelKey = client.widget ? 'codex.widget.panel' : 'codex.settings.panel'
  let panel, draft, conflict = false, confirm
  let selectedModel = '', selectedProfile = ''
  let widget = client.state?.widget
  const session = createSession(client, { render, adopt, notice })
  const { run } = session
  const tabs = document.querySelector('.mode-options')
  const narrow = matchMedia('(max-width: 480px)')
  const dirty = () => draft && (draft.editor.dirty() || selectedModel !== draft.model)

  function notice(value = '', error = false) {
    const local = panel === 'codex' && ['save','saveModel','test'].includes(session.busy)
    text('mode-notice', local ? '' : value, error)
    text('message', local ? value : '', error)
    if (local && value) el('message').scrollIntoView({block:'nearest'})
    if (!session.value && error) el('effective').textContent = '读取配置失败'
  }

  function adopt(snapshot, reset) {
    const { settings, models, profiles, ownsGlobal } = snapshot
    if (!panel) {
      try { panel = localStorage.getItem(panelKey) } catch {}
      if (!modes.includes(panel)) panel = effective(snapshot)
    }
    const keep = !reset && dirty()
    const key = editorKey(snapshot)
    conflict = !!keep && draft.key !== key
    if (!keep) {
      if (ownsGlobal) {
        selectedModel = settings.model
        if (draft?.key !== key || reset) {
          const open = new Set([...el('prompts').querySelectorAll('[aria-expanded=true]')].map(button => button.id))
          const editor = makeEditor(el('prompts'), el('llm-response-limit'), settings, edit, open)
          draft = { key, model: settings.model, editor }
        }
      } else {
        draft = undefined
        el('prompts').replaceChildren()
        if (!models.includes(selectedModel)) {
          selectedModel = models.includes(snapshot.preferredModel) ? snapshot.preferredModel : models[0] || ''
        }
      }
    }
    if (ownsGlobal) selectedProfile = snapshot.priorId || ''
    else if (reset || session.value?.ownsGlobal || selectedProfile === session.value?.activeProfileId ||
      !profiles.some(item => item.id === selectedProfile)) {
      selectedProfile = profiles.find(item => item.id === snapshot.activeProfileId)?.id || profiles[0]?.id || ''
    }
  }

  function edit() {
    notice()
    render()
  }

  const pendingRestore = snapshot => ['cleanup','retry'].includes(snapshot.recoveryAction)

  function renderApi(snapshot, blocked) {
    const { profiles, settings, activeProfileId, ownsGlobal } = snapshot
    const selected = profiles.find(item => item.id === selectedProfile)
    options(profile, profiles.map(item => [item.id, item.name + (item.id === activeProfileId ? '（当前）' : '')]), selectedProfile)
    el('profile-field').hidden = !profiles.length || (ownsGlobal && !selected)
    el('profile-label').textContent = ownsGlobal ? '接管前配置' : 'API 配置'
    profile.disabled = blocked || ownsGlobal
    el('activate-profile').hidden = ownsGlobal
    el('api-model').textContent = publicText(selected?.model) || '尚未配置'
    el('api-key-state').textContent = selected?.hasApiKey ? '已保存' : '未保存'
    const current = selected?.id === activeProfileId && !!selected
    el('activate-profile').disabled = blocked || ownsGlobal || conflict || pendingRestore(snapshot) || !selected || current
    el('activate-profile').textContent = current ? '当前配置' : '设为当前'
    el('return-previous').hidden = !ownsGlobal
    el('return-previous').disabled = blocked
    el('restore-api').hidden = ownsGlobal || settings.enabled || !current || !selected?.model
    el('restore-api').disabled = blocked || pendingRestore(snapshot)
    el('configure-api').disabled = blocked
    el('configure-api').hidden = client.widget
    const prior = profiles.find(item => item.id === snapshot.priorId)
    el('return-previous').textContent = prior ? '恢复到「' + publicText(prior.name) + '」' : '恢复接管前的配置'
    el('off-heading').textContent = settings.enabled ? '关闭全局 LLM' : '全局 LLM 已关闭'
    el('off-note').textContent = ownsGlobal ? '将恢复接管前的模型配置并保持全局 LLM 关闭。Codex 连接仍会待命。' :
      settings.enabled ? '关闭后将中断当前请求。已保存的模型配置和密钥会保留。' : '聊天、摘要和日报已停止调用模型。'
    el('disable-llm').hidden = ownsGlobal || !settings.enabled
    el('disable-llm').disabled = blocked
    el('restore-off').hidden = !ownsGlobal
    el('restore-off').disabled = blocked
  }

  function renderCodex(snapshot, blocked) {
    const { running, automatic, ownsGlobal, models, efforts, preferences, workspace: folder } = snapshot
    const { busy } = session
    const chosen = models.includes(selectedModel)
    const unavailable = running && (!chosen || snapshot.failedModels?.includes(selectedModel))
    const status = busy === 'start' ? '正在启动…' : busy === 'stop' ? '正在停止…' :
      busy === 'takeover' ? '正在测试模型…' : busy === 'restore' ? '正在恢复…' :
      unavailable ? (chosen ? '该模型上次调用失败，请重新测试' : '模型不可用，请刷新') :
      ownsGlobal ? (snapshot.settings.enabled ? '已接管全局 LLM' : '接管中，LLM 已关闭') : running ? '已连接' : '未启动'
    el('state').textContent = 'Codex · ' + status
    el('state').dataset.online = String(running && !unavailable)
    const cancel = el('cancel-request')
    const anchor = ['saveModel','test'].includes(busy) ? el('message') : el('release')
    if (cancel.nextElementSibling !== anchor) anchor.before(cancel)
    cancel.hidden = !session.cancellable
    el('cancel-request').disabled = !session.cancellable
    el('cancel-request').textContent = ['takeover','saveModel','test'].includes(busy) ? '取消测试' : '取消操作'
    el('release').hidden = !ownsGlobal || session.cancellable
    el('release').disabled = blocked
    el('stop-codex').hidden = !running || session.cancellable
    el('stop-codex').disabled = blocked
    el('start').hidden = ownsGlobal || session.cancellable
    el('start').disabled = blocked || conflict || (running && !chosen) || pendingRestore(snapshot)
    el('start').textContent = running ? '测试并接管' : automatic ? '启动并接管' : '启动连接'
    el('takeover').setAttribute('aria-checked', String(automatic))
    el('takeover').disabled = blocked
    const next = snapshot.lastModel ? '「' + publicText(modelLabel(snapshot.lastModel)) + '」' : '默认可用模型'
    const future = automatic ? '下次启动时将测试' + next + '并接管。' : '下次启动时只连接，不切换全局模型。'
    text('preference-error',snapshot.preferenceError,true)
    el('takeover-note').textContent = future + (ownsGlobal ?
      '停用前请停止连接，或使用下方「恢复并禁用插件」。管理器直接禁用后需重新启用才能恢复。' :
      (automatic ? '' : '接管前会发送一次模型测试请求。') + '接管后，聊天、摘要和日报将通过 Codex 发送至 OpenAI。')
    el('form').hidden = !running && !draft
    el('form').setAttribute('aria-busy', String(!!busy))
    el('fields').disabled = blocked
    const choices = models.map(id => [id, modelLabel(id)])
    if (!chosen) choices.unshift([selectedModel, selectedModel ? modelLabel(selectedModel) + '（不可用）' : '暂无可用模型', true])
    options(model, choices, selectedModel)
    model.disabled = !running || conflict || !models.length
    el('models').disabled = !running
    el('models').textContent = busy === 'models' ? '获取中…' : '获取模型'
    const group = chosen && Object.hasOwn(efforts, selectedModel) && efforts[selectedModel]
    el('effort-field').hidden = !group?.supported?.length
    if (group?.supported?.length) {
      const saved = preferences?.[selectedModel]
      const value = selectedEffort(group, saved)
      options(effort, group.supported.map(level => [
        level, (levels.has(level) ? levels.get(level) + ' · ' : '') + level + (group.fallback === level ? '（默认）' : '')
      ]), value)
      effort.disabled = conflict || group.supported.length < 2
      el('effort-state').textContent = busy === 'effort' ? '保存中…' : '仅 FduNav 生效'
    }
    el('workspace-section').hidden = !folder || !running
    workspace.title.textContent = '工作区 · ' + (publicText(folder?.name).split(/[\\/]/).at(-1) || '自动')
    el('workspace-status').textContent = folder?.missing ? '原目录已失效，已改用临时目录。' :
      '后续只读会话将使用此目录。恢复自动后使用临时目录。'
    el('reset').disabled = !(folder?.name || folder?.missing)
    el('editor').hidden = !draft
    draft?.editor.setReadOnly(conflict || !ownsGlobal)
    el('save').hidden = !draft
    el('save').disabled = !ownsGlobal || conflict || !chosen || !dirty()
    const switching = ownsGlobal && chosen && selectedModel !== snapshot.settings.model
    text('model-change', switching ? '当前模型仍为 ' + modelLabel(snapshot.settings.model) +
      '。测试并保存后才会切换到 ' + modelLabel(selectedModel) + '。' : '')
    el('save').textContent = busy === 'saveModel' ? '测试并保存中…' : busy === 'save' ? '保存中…' : switching ? '测试并保存' : '保存'
    el('test').disabled = !running || !chosen || conflict
    el('test').textContent = busy === 'test' ? '测试中…' : '测试连接'
    el('chat').disabled = !ownsGlobal || !snapshot.settings.enabled || !running || unavailable || conflict || !!dirty()
  }

  function render() {
    const current = session.value
    const unavailable = !!session.busy || !session.active
    const blocked = unavailable || !session.fresh
    main.inert = !session.active
    el('widget-close').disabled = unavailable
    el('refresh').disabled = el('settings').disabled = unavailable
    el('disable-plugin').disabled = blocked || !current
    for (const mode of modes) {
      const selected = current && panel === mode
      el('mode-' + mode).disabled = !current || blocked
      el('mode-' + mode).setAttribute('aria-selected', String(!!selected))
      el('mode-' + mode).tabIndex = selected ? 0 : -1
      el('panel-' + mode).hidden = !selected
    }
    if (!current) return
    const active = effective(current)
    const name = active === 'codex' ? 'Codex' : current.settings.hasApiKey ? '自有 API' : '自定义接口'
    el('effective').dataset.mode = active
    el('effective').textContent = active === 'off' ? '全局 LLM 已关闭' : current.settings.model ?
      '当前全局模型 · ' + name + ' · ' + publicText(modelLabel(current.settings.model)) : '全局 LLM 已开启 · 尚未配置模型'
    el('recovery-panel').hidden = !current.recovery
    const kind = current.recoveryAction ?? 'retry'
    el('recovery-panel').dataset.kind = kind
    el('retry-restore').textContent = kind === 'cleanup' ? '清理上次接管' : kind === 'dismiss' ? '知道了' : '重试恢复'
    el('retry-restore').disabled = blocked
    text('recovery', current.recovery, kind === 'retry')
    el('conflict').hidden = !conflict
    renderApi(current, blocked)
    renderCodex(current, blocked)
  }

  // A host overlay may hide our iframe without a visibilitychange event.
  // Check again at dispatch, before observer callbacks can run.
  document.addEventListener('click', event => {
    if (isVisible() && (event.detail <= 1 || !event.target.closest('button'))) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }, true)
  main.addEventListener('keydown', event => {
    if (event.repeat && ['Enter',' '].includes(event.key) && event.target.closest('button')) event.preventDefault()
    if (event.key === 'Escape' && session.cancellable && !dialog.open && !event.isComposing && !event.defaultPrevented) {
      event.preventDefault()
      session.cancel()
    }
  })
  el('cancel-request').onclick = session.cancel

  function ask(id, work) {
    if (!session.active || session.busy || dialog.open) return
    const disable = id === 'disable-plugin'
    if (!disable && !dirty()) return work()
    const discard = dirty() ? '未保存的修改将丢失。' : ''
    el('confirm-title').textContent = disable ? '恢复并禁用插件？' : '放弃未保存的修改？'
    el('confirm-description').textContent = disable ?
      '将先恢复原配置、停止连接，再禁用 Codex 插件。' + discard : '继续执行「' + (el(id).textContent || el(id).title) + '」。'
    el('confirm-action').textContent = disable ? '恢复并禁用' : '放弃并继续'
    const revision = session.value?.revision
    confirm = () => {
      if (revision !== session.value?.revision) return notice('连接状态已变化，请重新确认操作。', true)
      return work()
    }
    dialog.showModal()
  }

  function cancelDialog() {
    confirm = undefined
    if (dialog.open) dialog.close()
  }
  dialog.oncancel = cancelDialog
  el('cancel-action').onclick = cancelDialog
  el('confirm-action').onclick = () => {
    const work = confirm
    cancelDialog()
    if (session.active) work?.()
  }
  const command = (name, input, reset = false) => run(name, async action => {
    await action(name, input)
  }, reset)
  function selectPanel(mode) {
    if (!session.active || session.busy || !session.value || dialog.open) return
    panel = mode
    try { localStorage.setItem(panelKey, mode) } catch {}
    edit()
  }
  for (const mode of modes) el('mode-' + mode).onclick = () => selectPanel(mode)
  const orient = () => tabs.setAttribute('aria-orientation',narrow.matches ? 'vertical' : 'horizontal')
  orient()
  narrow.addEventListener('change',orient)
  tabs.onkeydown = event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
    const index = modes.indexOf(panel)
    const step = narrow.matches ? ['ArrowUp','ArrowDown'] : ['ArrowLeft','ArrowRight']
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? modes.length - 1 :
      event.key === step[0] ? (index + modes.length - 1) % modes.length :
      event.key === step[1] ? (index + 1) % modes.length : -1
    if (target < 0) return
    event.preventDefault()
    selectPanel(modes[target])
    el('mode-' + panel).focus()
  }
  profile.onchange = () => {
    selectedProfile = profile.value
    edit()
  }
  model.onchange = () => {
    selectedModel = model.value
    edit()
  }
  effort.onchange = () => command('effort', { model: selectedModel, level: effort.value })
  el('form').onsubmit = event => event.preventDefault()
  el('refresh').onclick = () => ask('refresh', () => run('refresh', undefined, true))
  el('settings').onclick = el('configure-api').onclick = () => client.widget
    ? run('settings', () => client.navigate('settings.llm'))
    : ask('settings', () => run('settings', () => client.showOriginal()))
  el('activate-profile').onclick = () => run('activateProfile',async action => {
    const next = await action('activateProfile',{id:selectedProfile})
    return next.settings.enabled ? '已切换当前配置。' : '配置已选中，全局 LLM 仍处于关闭状态。'
  })
  el('restore-api').onclick = () => command('setEnabled', { enabled: true })
  el('retry-restore').onclick = () => ask('retry-restore', () => command('restore', {}, true))
  el('disable-llm').onclick = () => command('setEnabled', { enabled: false })
  for (const id of ['return-previous','release']) el(id).onclick = () => ask(id, () => command('restore', {}, true))
  el('restore-off').onclick = () => ask('restore-off', () => command('restoreOff', {}, true))
  el('start').onclick = () => {
    const { running, automatic } = session.value
    const selected = selectedModel ? { model: selectedModel } : {}
    return running ? command('takeover', selected, true) : command('start', { automatic, ...selected }, true)
  }
  el('stop-codex').onclick = () => ask('stop-codex', () => command('stop', {}, true))
  el('takeover').onclick = () => command('automatic', {enabled:!session.value.automatic})
  el('models').onclick = () => command('models')
  el('test').onclick = () => run('test', async action => {
    const result = await action('test', { model: selectedModel })
    return Number.isFinite(result.elapsedMs) ? '测试成功 · ' + Math.round(result.elapsedMs) + ' ms' : '测试成功'
  })
  el('save').onclick = () => {
    try {
      const edits = draft.editor.read()
      void run(selectedModel !== draft.model ? 'saveModel' : 'save', async action => {
        await action('save', { model: selectedModel, edits })
        return '已保存。'
      }, true)
    } catch (error) {
      text('message', error.message, true)
    }
  }
  el('pick').onclick = () => command('workspace', { mode: 'pick' })
  el('reset').onclick = () => command('workspace', { mode: 'reset' })
  el('chat').onclick = () => run('chat', () => client.navigate('page.chat'))
  el('disable-plugin').onclick = () => ask('disable-plugin', () => command('disable', {}, true))
  el('widget-close').onclick = () => ask('widget-close', () => run('close', () => client.close()))

  function drag() {
    if (!session.active || !client.widget) return
    const { x, y, width, height } = el('widget-drag').getBoundingClientRect()
    const regions = width && height ? [{ x, y, width, height }] : []
    void client.setDragRegions(regions).catch(() => {})
  }
  function lockedWidget() {
    return client.widget && (!widget?.visible || widget.locked)
  }
  function isVisible() {
    if (document.hidden || lockedWidget()) return false
    const root = document.documentElement
    return innerWidth > 0 && innerHeight > 0 && root.checkVisibility({visibilityProperty:true})
  }
  // A zero-sized iframe can regain layout while Chromium still defers both
  // observers. Check only geometry until the normal 8 s refresh takes over.
  let layoutTimer, layoutChecks = 0
  function syncVisibility() {
    const visible = isVisible()
    if (visible || document.hidden || lockedWidget()) {
      clearTimeout(layoutTimer)
      layoutTimer = undefined
      layoutChecks = 0
    } else if (!layoutTimer && layoutChecks < 20) {
      layoutChecks++
      layoutTimer = setTimeout(() => {
        layoutTimer = undefined
        syncVisibility()
      }, 400)
    }
    if (!visible) cancelDialog()
    session.setActive(visible)
  }
  function syncWidget() {
    main.hidden = !!lockedWidget()
    text('widget-status', main.hidden ? '请从托盘的「桌面组件」显示并解锁窗口。' : '')
    syncVisibility()
    drag()
  }
  function refreshVisible() {
    const wasActive = session.active
    syncVisibility()
    if (wasActive && session.active) void session.observe()
  }
  function theme(value) {
    document.documentElement.dataset.theme = value
  }

  theme(client.theme)
  const stops = [client.onTheme(theme), client.onChanged(refreshVisible)]
  let observer
  if (client.widget) {
    document.body.classList.add('widget')
    el('widget-titlebar').hidden = false
    el('settings').textContent = '主窗口 LLM 设置'
    stops.push(client.onState(state => {
      widget = state.widget
      syncWidget()
    }))
    observer = new ResizeObserver(drag)
    observer.observe(el('widget-drag'))
  } else {
    followAppearance()
  }
  render()
  if (client.widget) syncWidget()
  else syncVisibility()
  const layout = new ResizeObserver(syncVisibility)
  const coverage = new IntersectionObserver(syncVisibility)
  layout.observe(document.documentElement)
  coverage.observe(document.documentElement)
  const timer = setInterval(refreshVisible, 8000)
  document.addEventListener('visibilitychange', syncVisibility)
  window.addEventListener('focus', refreshVisible)
  document.addEventListener('pointerenter', syncVisibility)
  window.addEventListener('pagehide', () => {
    clearInterval(timer)
    clearTimeout(layoutTimer)
    document.removeEventListener('pointerenter', syncVisibility)
    narrow.removeEventListener('change',orient)
    session.setActive(false)
    layout.disconnect()
    coverage.disconnect()
    observer?.disconnect()
    for (const stop of stops) stop?.()
    window.removeEventListener('focus', refreshVisible)
    document.removeEventListener('visibilitychange', syncVisibility)
  }, { once: true })
}

el('refresh').append(icon('refresh'))
if (window === parent) text('mode-notice', '请在 FduNav 中打开插件。', true)
else void connect().then(mount).catch(error => text('mode-notice', error.message || '无法连接 FduNav。', true))
