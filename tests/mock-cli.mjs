// Offline stdio fixture. Never calls Codex, FduNav or a network service.
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'

const scenario = process.argv[2]
const useTerra = scenario === 'app-server' || scenario === 'terra'
if (scenario === 'app-server') {
  assert.equal(process.env.CODEX_API_KEY, undefined)
  assert.equal(process.env.OPENAI_API_KEY, undefined)
  for (const feature of ['shell_tool', 'apps', 'hooks', 'plugins', 'view_image']) {
    assert.ok(process.argv.includes('features.' + feature + '=false'))
  }
}
const send = obj => process.stdout.write(JSON.stringify(obj) + '\n')
let thread, history
const turnId = 'turn-id', threadId = 'thread-id'
const event = (method, params) => send({ method, params: { turnId, threadId, ...params } })

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  const result = value => send({ id, result: value })
  switch (method) {
    case 'initialize':
      assert.ok(params.capabilities.experimentalApi)
      result({})
      break
    case 'initialized': break
    case 'account/read':
      result({ account: { type: scenario === 'apiKey' ? 'apiKey' : 'chatgpt' } })
      break
    case 'model/list':
      result({ data: [...(useTerra ? [{ model: 'gpt-6.1-terra' }] : []), { model: 'mock-model', isDefault: true }, { model: 'hidden', hidden: true }] })
      break
    case 'config/read':
      result({ config: { mcp_servers: { example: {} } } })
      break
    case 'thread/start':
      thread = params
      assert.equal(thread.model, useTerra ? 'gpt-6.1-terra' : 'mock-model')
      if (process.env.FIXTURE_CWD) assert.equal(thread.cwd, process.env.FIXTURE_CWD)
      assert.equal(thread.ephemeral, true)
      assert.deepEqual(thread.environments, [])
      assert.equal(thread.approvalPolicy, 'never')
      assert.equal(thread.modelProvider, 'openai')
      assert.equal(thread.config['mcp_servers.example.enabled'], false)
      assert.equal(thread.sandbox, 'read-only')
      result({ thread: { id: threadId, ephemeral: true }, sandbox: { type: 'readOnly', networkAccess: false },
        approvalPolicy: 'never', modelProvider: 'openai' })
      break
    case 'mcpServerStatus/list':
      result({ data: [{ runtimeStatus: scenario === 'mcp' ? 'connected' : 'disabled' }] })
      break
    case 'thread/inject_items':
      history = params.items
      result({})
      break
    case 'turn/start': {
      const prompt = params.input[0].text
      assert.equal(params.threadId, threadId)
      assert.deepEqual(params.environments, [])
      result({ turn: { id: turnId } })
      if (prompt === 'wait') break
      if (prompt === 'local') {
        event('item/started', { item: { type: 'imageView' } })
        break
      }
      if (prompt === 'call' || prompt === 'unknown') {
        if (prompt === 'call') assert.ok(thread.dynamicTools.some(t => t.name === 'fdunav_list_events'))
        send({ id: 987, method: 'item/tool/call', params: { turnId, threadId, callId: 'sample',
          tool: prompt === 'call' ? 'fdunav_list_events' : 'unavailable', arguments: { limit: 2 } } })
        break
      }
      if (prompt === 'fail') {
        event('turn/completed', { turn: { id: turnId, status: 'failed',
          error: { message: 'private fixture data', codexErrorInfo: 'unauthorized' } } })
        break
      }
      let text = 'OK'
      if (prompt === 'summary') text = '{"relevance":"related","summary":"讲座通知"}'
      if (prompt === 'daily') text = '[{"kind":"news","title":"讲座","evidence":"参加讲座"}]'
      if (prompt.startsWith('{')) {
        const q = JSON.parse(prompt)
        if (q.notice) text = JSON.stringify({ relevance:'related', summary: '讲座通知' })
        if (q.data?.body) text = JSON.stringify([{kind:'news',title:'讲座',evidence:'参加讲座'}])
        if (q.data?.items) text = JSON.stringify({overview:'今天有讲座',advice:[{itemId:'',text:'提前到场',action:''}]})
        if (q.turns) text = JSON.stringify({facts:['模拟事实'], actions:[], pending:[], preferences:[],
          memories:[{kind:'preference',text:'偏好简洁',evidence:'喜欢简洁的回复',confidence:0.9}]})
        if (q.draft) text = q.corrections ? '修订后的内容' : JSON.stringify({corrections:['请简化'], facts:[]})
      }
      if (history?.at(-1).type === 'function_call_output') {
        assert.equal(history.at(-1).type, 'function_call_output')
        assert.equal(history.at(-1).call_id, history.at(-2).call_id)
        assert.equal(history.at(-2).name, 'fdunav_list_events')
        assert.equal(history.at(-1).output, '[]')
        text = '没有日程。'
      }
      const item = { id: 'aa', type: 'agentMessage', phase: prompt === 'legacy' ? null : 'final_answer' }
      event('item/started', { item: { ...item, id: 'before', phase: 'commentary' } })
      event('item/agentMessage/delta', { itemId: 'before', delta: 'ignore' })
      event('item/completed', { item: { ...item, id: 'before', phase: 'commentary', text: 'ignore' } })
      event('item/started', { item })
      for (const delta of text) event('item/agentMessage/delta', { itemId: item.id, delta })
      event('item/completed', { item: { ...item, text } })
      event('thread/tokenUsage/updated', { tokenUsage: { last: { inputTokens: 10, outputTokens: 4, cachedInputTokens: 3 } } })
      event('turn/completed', { turn: { id: turnId, status: 'completed' } })
      break
    }
    default:
      throw Error('Unexpected RPC ' + method)
  }
}
