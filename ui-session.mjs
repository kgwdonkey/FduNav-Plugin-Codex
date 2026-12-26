import { bounded } from './ui-request.mjs'

export function createSession(client, { render, adopt, notice, readTimeout = 2500 }) {
  let active = false, busy = '', epoch = 0
  let current, reading, fresh = false, queued = false, readFailed = false, pending

  function accept(snapshot, reset = false) {
    if (!snapshot?.settings || snapshot.revision == null) throw Error('无法读取连接状态，请刷新。')
    adopt(snapshot, reset)
    current = snapshot
    fresh = true
  }

  // The SDK can cancel a service, but an in-flight prepare or a dropped
  // response can still leave its promise pending. Bound the whole read.
  async function readSnapshot(token) {
    for (let attempt = 0; ; attempt++) {
      const request = reading = new AbortController()
      const {signal} = request
      const deadline = Error('读取连接状态超时，请点击刷新连接。')
      try {
        return await bounded(signal, readTimeout, deadline, scope => client.snapshot(scope))
      } catch (error) {
        if (error !== deadline || attempt || token !== epoch) throw error
      } finally {
        if (reading === request) reading = undefined
      }
    }
  }

  async function observe() {
    if (!active) return
    if (busy || reading) {
      queued = true
      return
    }
    const token = ++epoch
    queued = false
    try {
      const snapshot = await readSnapshot(token)
      if (token !== epoch) return
      accept(snapshot)
      if (readFailed) notice()
      readFailed = false
    } catch (error) {
      if (token === epoch) {
        readFailed = true
        notice(error.message || '无法读取当前状态，请刷新。', true)
      }
    } finally {
      if (token === epoch) render()
      if (queued && !busy && !reading) void observe()
    }
  }

  async function run(name, work, reset = false) {
    if (!active || busy || (!fresh && !['refresh','settings','close'].includes(name))) return
    const token = ++epoch
    const valid = () => token === epoch && active
    reading?.abort()
    reading = undefined
    busy = name
    pending = ['start','takeover','test','models','workspace','saveModel'].includes(name) ? new AbortController() : null
    const signal = pending?.signal
    readFailed = false
    notice()
    render()
    let next = current
    const action = async (method, input = {}) => {
      if (!valid() || !next) throw Error('窗口状态已变化。')
      signal?.throwIfAborted()
      const result = await client.action(method, { ...input, revision: next.revision }, signal)
      signal?.throwIfAborted()
      next = result
      return next
    }
    try {
      if (name === 'refresh') next = await readSnapshot(token)
      const message = await work?.(action)
      if (!valid()) return
      if (next !== current || name === 'refresh') accept(next, reset)
      if (message) notice(message)
    } catch (error) {
      if (!valid()) return
      if (next !== current && next?.settings) accept(next, reset)
      if (signal?.aborted) notice('已请求取消。')
      else notice(error.message || '操作失败，请刷新后重试。', true)
      if (name === 'refresh') readFailed = true
      else queued = true
    } finally {
      pending = null
      busy = ''
      render()
      if (queued || !valid()) void observe()
    }
  }

  return {
    get cancellable() { return !!pending && !pending.signal.aborted },
    cancel() {
      if (!active || !pending || pending.signal.aborted) return
      pending.abort()
      render()
    },
    get fresh() { return fresh },
    get active() { return active },
    get busy() { return busy },
    get value() { return current },
    observe,
    run,
    setActive(value) {
      if (value === active) return
      active = value
      ++epoch
      fresh = queued = false
      reading?.abort()
      reading = undefined
      render()
      if (active) void observe()
    }
  }
}
