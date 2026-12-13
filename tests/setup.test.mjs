import { provider } from '../profile.mjs'
const terra = provider.preferredModel
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, rm, readFile, stat, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { activate, id, modelLabel, initialModel } from '../fdunav.mjs'
import { workspaces } from '../bridge/workspace.mjs'
import { installPage } from '../bridge/desktop.mjs'
import { downloadCli } from '../bridge/download.mjs'

const url = 'http://127.0.0.1:46357/' + 'c'.repeat(32) + '/v1'
async function home(t) {
  const dir = await mkdtemp(join(tmpdir(), 'fdunav-tests-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('Terra is preselected, explicit choices persist and a missing Terra needs a choice', () => {
  const ids = ['other', 'codex-default', terra]
  assert.equal(modelLabel(terra), 'GPT-6.1 Terra')
  assert.equal(initialModel(ids, {}, url), terra)
  assert.equal(initialModel(ids, { baseUrl: url, model: 'other' }, url), 'other')
  assert.equal(initialModel(ids, { baseUrl: url, model: 'codex-default' }, url), terra)
  assert.equal(initialModel(['other'], {}, url), '')
})

test('activation protects the old secret, rolls back on failure and preserves prompts', async () => {
  let current = { enabled: false, hasApiKey: true, baseUrl: 'https://example.invalid', model: 'old',
    chatPrompt: '原有提示词', connectionTestPrompt: '原有测试词' }
  const original = { ...current }
  let ids = ['other', 'codex-default']
  let failure = true
  const client = { async llm(name, input) {
    if (name === 'setEnabled') current.enabled = input
    if (name === 'models') return ids
    if (name === 'test') {
      assert.equal(input.apiKey, '')
      assert.equal(input.clearApiKey, true)
      assert.equal(input.connectionTestPrompt, 'Reply with only OK.')
      if (failure) throw Error('no permission')
    }
    if (name === 'save') current = { ...input, enabled: true, hasApiKey: false }
    return { ...current }
  } }
  await assert.rejects(activate(client, original, url, terra), /备份/)
  await assert.rejects(activate(client, original, url, terra, true), /暂不可用/)
  assert.deepEqual(current, original)
  ids.push(terra)
  await assert.rejects(activate(client, original, url, terra, true), /no permission/)
  assert.deepEqual(current, original)
  failure = false
  const result = await activate(client, original, url, terra, true)
  assert.equal(result.model, terra)
  assert.equal(result.chatPrompt, original.chatPrompt)
  assert.equal(result.connectionTestPrompt, original.connectionTestPrompt)
  await assert.rejects(activate(client, original, url, terra, true), /已变化/)
})

test('no directory required, later selection survives restart, missing path falls back and reset removes it', async t => {
  const dir = await home(t)
  const selected = join(dir, 'notes')
  await mkdir(selected)
  const temporary = join(dir, 'empty')
  const file = join(dir, 'workspace.json')
  let choice = await workspaces(dir, temporary)
  assert.deepEqual(choice.info(), {name: '', missing: false})
  assert.equal(await choice.current(), temporary)
  await assert.rejects(choice.choose('relative'))
  await choice.choose(selected)
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o077, 0)
  choice = await workspaces(dir, temporary)
  assert.equal(await choice.current(), JSON.parse(await readFile(file, 'utf8')).directory)
  assert.deepEqual(choice.info(), { name: 'notes', missing: false })
  await rm(selected, {recursive:true})
  assert.equal(await choice.current(), temporary)
  assert.equal(choice.info().missing, true)
  await choice.choose(null)
  await assert.rejects(stat(file), { code:'ENOENT' })
})

test('folder requests require fresh plugin state, reject stale sessions and honour cancellation', async t => {
  const dir = await home(t)
  const session = randomUUID()
  const request = () => ({ action:'pick', session, time:Date.now(), nonce:randomUUID() })
  let entry = request()
  let count = 0
  const client = { read: async () => entry, write: async (key,value) => { entry = value } }
  const choice = await workspaces(dir, 'temp', async () => {
    count++
    if (count === 1) entry = null
    return count === 2 ? '' : dir
  })
  await choice.sync(client, randomUUID())
  entry.time -= 60000
  await choice.sync(client, session)
  assert.equal(count, 0)
  for (let i=0; i<3; i++) {
    entry = request()
    await choice.sync(client, session)
    if (i < 2) assert.equal(await choice.current(), 'temp')
    if (i === 1) assert.equal(entry.cancelled, true)
  }
  assert.ok(entry.workspace.name)
  entry = {...request(), action:'reset'}
  await choice.sync(client, session)
  assert.equal(await choice.current(), 'temp')
})

test('respect safe mode, disabled copies and newer plugin releases', async () => {
  for (const [safeMode, version, enabled] of [[true,'1.1.0',true],[false,'1.1.0',false],[false,'9.9.9',true]]) {
    const calls=[]
    const client={ async plugins(name) {
      calls.push(name)
      return { safeMode, installed:[{ manifest:{ id, version }, enabled }] }
    } }
    await assert.rejects(installPage(client))
    assert.deepEqual(calls,['get'])
  }
})

test('a corrupted Codex download cannot be extracted or executed', async t => {
  const dir = await home(t)
  await assert.rejects(downloadCli(dir, async (url,opts) => {
    assert.equal(new URL(url).hostname,'registry.npmjs.org')
    assert.equal(opts.redirect,'error')
    return new Response('not a package')
  }), /校验失败/)
  assert.deepEqual(await readdir(dir),[])
})
