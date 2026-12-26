const pendingBySdk = new WeakMap()

export function createModelClient(sdk) {
  const model = sdk?.model
  const service = model ?? sdk?.llm
  if (typeof service?.status !== 'function' || typeof service?.complete !== 'function') {
    throw Error('需要 FduNav API 2 的 model 服务，或 API 1 的 llmGenerate 权限。')
  }
  async function invoke(method, ...args) {
    const result = await service[method](...args)
    if (!model) return result
    if (result?.ok !== true) throw Error(result?.error || '模型服务调用失败。')
    return result.data
  }
  const status = () => invoke('status')
  const pending = pendingBySdk.get(sdk) ?? new Set()
  pendingBySdk.set(sdk,pending)
  async function generate(messages, {signal, onDelta, requestId = globalThis.crypto.randomUUID()} = {}) {
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(requestId) || pending.has(requestId)) {
      throw Error('请求编号无效或重复。')
    }
    if (onDelta !== undefined && typeof onDelta !== 'function') throw TypeError('onDelta 必须是函数。')
    if (onDelta && typeof service.stream !== 'function') throw Error('当前 SDK 未提供流式生成。')
    if (signal && typeof service.cancel !== 'function') throw Error('当前 SDK 未提供取消操作。')
    signal?.throwIfAborted()
    pending.add(requestId)
    const cancel = () => { void invoke('cancel',requestId).catch(()=>{}) }
    try {
      if (!await status()) throw Error('全局 LLM 已关闭。')
      signal?.throwIfAborted()
      signal?.addEventListener('abort',cancel,{once:true})
      const input = {requestId,messages}
      const answer = onDelta
        ? await invoke('stream', input, piece=>{ if (!signal?.aborted) onDelta(piece) })
        : await invoke('complete', input)
      signal?.throwIfAborted()
      return answer
    } catch (error) {
      signal?.throwIfAborted()
      throw error
    } finally {
      signal?.removeEventListener('abort',cancel)
      pending.delete(requestId)
    }
  }
  return Object.freeze({ status, generate })
}
