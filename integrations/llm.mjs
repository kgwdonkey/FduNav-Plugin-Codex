// Optional helper for another FduNav plugin's own package.
// The caller declares llmGenerate and supplies its own connected PluginSDK instance.
const pendingBySdk = new WeakMap()

export function createModelClient(sdk) {
  const service = sdk?.llm
  if (typeof service?.status !== 'function' || typeof service?.complete !== 'function') {
    throw Error('需要支持 llmGenerate 的 FduNav 插件 SDK。')
  }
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
    const cancel = () => { void Promise.resolve().then(()=>service.cancel(requestId)).catch(()=>{}) }
    try {
      if (!await service.status()) throw Error('全局 LLM 已关闭。')
      signal?.throwIfAborted()
      signal?.addEventListener('abort',cancel,{once:true})
      const input = {requestId,messages}
      const answer = onDelta
        ? await service.stream(input, piece=>{ if (!signal?.aborted) onDelta(piece) })
        : await service.complete(input)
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
  return Object.freeze({ status:()=>service.status(), generate })
}
