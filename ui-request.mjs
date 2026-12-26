// SDK cancellation is cooperative. A lost response must not hold UI state
// even if the transport never settles, and a late result has no consumer.
export async function bounded(signal, milliseconds, reason, work) {
  signal.throwIfAborted()
  const deadline = new AbortController()
  const scope = AbortSignal.any([signal,deadline.signal])
  const {promise, reject} = Promise.withResolvers()
  const abort = () => reject(scope.reason)
  scope.addEventListener('abort',abort,{once:true})
  const timer = setTimeout(() => deadline.abort(reason), milliseconds)
  try {
    return await Promise.race([promise,work(scope)])
  } finally {
    clearTimeout(timer)
    scope.removeEventListener('abort',abort)
  }
}
