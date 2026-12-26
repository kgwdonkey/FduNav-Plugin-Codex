import { createServer } from 'node:http'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { BridgeError, parseChat } from './protocol.mjs'
import { createHealth } from './health.mjs'

const maxBytes = 16 * 1024 * 1024

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

async function readChat(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new BridgeError(415, '仅接受 JSON。')
  }
  const parts = []
  let size = 0
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    size += part.length
    if (size > maxBytes) throw new BridgeError(413, '请求超过 16 MiB。')
    parts.push(part)
  }
  try {
    return parseChat(JSON.parse(Buffer.concat(parts).toString('utf8')),size)
  } catch (error) {
    if (error instanceof BridgeError) throw error
    if (size > 4*1024*1024) throw new BridgeError(413, '请求的非图片部分超过 4 MiB。')
    throw new BridgeError(400, '请求格式无效。')
  }
}

async function complete(codex, request, res, signal) {
  const meta = { id: 'chatcmpl-' + randomUUID(), created: Math.floor(Date.now() / 1000), model: request.model }
  const send = data => res.write('data: ' + JSON.stringify({ ...meta, object: 'chat.completion.chunk', ...data }) + '\n\n')
  const chunk = (delta, finish_reason = null) => send({ choices: [{ index: 0, delta, finish_reason }] })
  let started = false, buffered = '', timer
  function begin() {
    if (started) return
    started = true
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
    chunk({ role: 'assistant' })
  }
  function flush() {
    clearTimeout(timer)
    timer = undefined
    if (buffered && !signal.aborted && !res.destroyed) chunk({ content: buffered })
    buffered = ''
  }
  function emit(content) {
    if (!request.stream || !content || signal.aborted || res.destroyed) return
    if (!started) {
      begin()
      chunk({ content })
      return
    }
    buffered += content
    if (buffered.length >= 1024) flush()
    else timer ??= setTimeout(flush, 16)
  }

  // FduNav closes a stream after 60s without any bytes. Comments do not become chat content.
  const heartbeat = request.stream && setInterval(() => {
    if (signal.aborted || res.destroyed) return
    begin()
    res.write(': waiting\n\n')
  }, 15000)
  let result
  try {
    result = await codex.chat(request, signal, emit)
  } finally {
    if (heartbeat) clearInterval(heartbeat)
    flush()
  }
  signal.throwIfAborted()
  const reason = result.call ? 'tool_calls' : 'stop'
  if (!request.stream) {
    const message = { role: 'assistant', content: result.text || null }
    if (result.call) message.tool_calls = [result.call]
    json(res, 200, { ...meta, object: 'chat.completion', usage: result.usage,
      choices: [{ index: 0, message, finish_reason: reason }] })
    return
  }
  begin()
  if (result.call) chunk({ tool_calls: [{ index: 0, ...result.call }] })
  chunk({}, reason)
  if (result.usage) send({ choices: [], usage: result.usage })
  res.end('data: [DONE]\n\n')
}

export function createBridge(codex, {instance, apiKey, signal: lifetime, health: options}) {
  if (typeof instance !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(instance) ||
      typeof apiKey !== 'string' || !/^[0-9a-f]{64}$/.test(apiKey)) throw new Error('本机连接凭据无效。')
  const root = '/fdunav/' + instance + '/v1'
  const expected = Buffer.from('Bearer ' + apiKey)
  function authorized(req) {
    const values = req.headersDistinct.authorization
    if (values?.length !== 1) return false
    const actual = Buffer.from(values[0])
    return actual.length === expected.length && timingSafeEqual(actual,expected)
  }
  const health = options && createHealth(codex, options)
  let active = 0
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const models = req.method === 'GET' && req.url === root + '/models'
    const probe = health && req.method === 'GET' && req.url === root + '/health/models'
    const chat = req.method === 'POST' && req.url === root + '/chat/completions'
    if (req.socket.remoteAddress !== '127.0.0.1' || req.headersDistinct.host?.length !== 1 ||
        req.headers.host !== '127.0.0.1:' + req.socket.localPort ||
        'origin' in req.headers || 'sec-fetch-site' in req.headers ||
        lifetime?.aborted || !authorized(req) || (!models && !chat && !probe)) {
      return json(res, 404, { error: { message: '接口不可用。' } })
    }
    if (probe) {
      try {
        const ids = await health.read()
        if (!res.destroyed) json(res, 200, { object: 'list', data: ids.map(id => ({ id })) })
      } catch {
        if (!res.destroyed) json(res, 503, { error: { message: '无法检查连接状态。' } })
      }
      return
    }
    if (active >= 4) return json(res, 429, { error: { message: '请稍后重试。' } })
    active++
    const client = new AbortController()
    const timeout = AbortSignal.timeout(models ? 25000 : 230000)
    const signal = AbortSignal.any(lifetime ? [lifetime,client.signal,timeout] : [client.signal,timeout])
    res.once('close', () => client.abort())
    let request
    try {
      if (models) {
        const ids = await (health ? health.requestModels(signal) : codex.models(signal))
        signal.throwIfAborted()
        json(res, 200, { object: 'list', data: ids.map(id => ({ id, object: 'model', owned_by: 'codex' })) })
      } else {
        request = await readChat(req)
        await complete(codex, request, res, signal)
        health?.chat(request.model)
      }
    } catch (error) {
      if (res.destroyed || client.signal.aborted) return
      if (request && !lifetime?.aborted) health?.chat(request.model, error)
      const problem = timeout.aborted || error?.name === 'TimeoutError' ? new BridgeError(504, 'Codex 请求超时。')
        : error instanceof BridgeError ? error : new BridgeError(502, 'Codex 本地连接失败。')
      const body = { error: { message: problem.message } }
      if (res.headersSent) res.end('data: ' + JSON.stringify(body) + '\n\n')
      else json(res, problem.status, body)
    } finally {
      active--
    }
  })
  if (health) {
    server.failedModels = health.failures
    server.refreshModels = health.refreshModels
    server.requestModels = health.requestModels
    server.once('close', health.close)
  }
  server.once('close',()=>expected.fill(0))
  server.maxConnections = 24
  return server
}
