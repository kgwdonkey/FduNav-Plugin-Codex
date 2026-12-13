import assert from 'node:assert/strict'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCodex } from '../bridge/codex.mjs'
import { parseChat } from '../bridge/protocol.mjs'

const dir = await mkdtemp(join(tmpdir(), 'fdunav-smoke-'))
try {
  const codex = createCodex(dir)
  const signal = AbortSignal.timeout(60000)
  const list = await codex.models(signal)
  assert.ok(list.length > 1)
  console.log('ChatGPT 模式，读取到 ' + (list.length - 1) + ' 个模型。')
  const request = parseChat({ model: list[0], messages: [{ role: 'user', content: 'Reply with only OK.' }] })
  let answer = ''
  const result = await codex.chat(request, signal, delta => { answer += delta })
  assert.equal(answer, result.text)
  assert.ok(/^OK[.!]?$/i.test(answer.trim()))
  console.log('Codex 连接测试通过，返回 OK。')
} finally {
  await rmdir(dir).catch(() => {})
}
