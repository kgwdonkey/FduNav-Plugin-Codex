import {connect as connectPage} from '@fdunav/sdk'
import {bounded} from './ui-request.mjs'

async function read(promise) {
  const result = await promise
  if (!result?.ok) throw Error(result?.error || '宿主未返回有效结果。')
  return result.data
}

export async function connect() {
  // Install the SDK listener before load. A new document gets a fresh port
  // from the host if the first handshake was lost. Never loop on reload.
  const connecting = connectPage()
  let timer
  const arm = () => {
    timer = setTimeout(() => {
      if (location.protocol === 'fdunav-plugin:' && performance.getEntriesByType('navigation')[0]?.type === 'navigate') {
        location.reload()
      }
    }, 2500)
  }
  const stop = () => {
    clearTimeout(timer)
    window.removeEventListener('load', arm)
    window.removeEventListener('pagehide', stop)
  }
  if (document.readyState === 'complete') arm()
  else window.addEventListener('load', arm, {once:true})
  window.addEventListener('pagehide', stop, {once:true})
  const ctx = await connecting.finally(stop)
  const widget = ctx.ui.surface.startsWith('widget.')
  let controller = new AbortController()
  function cancel() {
    controller.abort()
    controller = new AbortController()
  }
  const gone = ctx.events.on('host:view.changed', ({widget: state}) => {
    if (widget && (!state?.visible || state.locked)) cancel()
  })
  window.addEventListener('pagehide', () => { gone(); cancel() }, {once:true})

  async function run(name, input, request) {
    const signal = request ? AbortSignal.any([controller.signal,request]) : controller.signal
    signal.throwIfAborted()
    const ticket = crypto.randomUUID()
    if (widget && (!ctx.ui.state.widget?.visible || ctx.ui.state.widget.locked)) throw Error('组件已隐藏或锁定。')
    const prepare = () => read(ctx.events.emit('codex.prepare', {ticket,widget}))
    if (name === 'snapshot') await prepare()
    else {
      // Never submit a command after its preparation expired or the page was hidden.
      await bounded(signal, 3000, Error('准备操作超时，未执行本次操作。请重试。'), prepare)
      if (document.hidden || !document.documentElement.checkVisibility({visibilityProperty:true})) {
        throw Error('页面已隐藏，请返回后重试。')
      }
    }
    signal.throwIfAborted()
    const snapshot = await read(ctx.services.self(signal).control(ticket, name, input))
    signal.throwIfAborted()
    if (name === 'disable') await read(ctx.host.plugins.setEnabled(ctx.plugin.id, false))
    return snapshot
  }
  return {
    widget,
    get state() { return ctx.ui.state },
    get theme() { return ctx.ui.theme },
    onState: listener => ctx.events.on('host:view.changed', listener),
    onChanged(listener) {
      const off = ctx.events.on('codex.changed', listener)
      const restart = ctx.events.on('host:backend.ready', listener)
      return () => { off(); restart() }
    },
    onTheme: listener => ctx.events.on('host:theme.changed', listener),
    snapshot: signal => run('snapshot', {}, signal),
    action: run,
    navigate: route => read(ctx.router.open(route)),
    showOriginal: () => read(ctx.ui.showOriginal()),
    close: () => read(ctx.window.widgets.close(ctx.ui.state.widget.id)),
    setDragRegions: regions => read(ctx.window.setDragRegions(regions))
  }
}
