import test from 'node:test'
import assert from 'node:assert/strict'
import { createSession } from '../ui-session.mjs'

const state = revision => ({ revision, settings: { enabled: true } })
const tick = () => new Promise(resolve => setImmediate(resolve))

async function setup(adapter, readTimeout) {
  const snapshots = [], errors = []
  const ui = createSession(adapter, {
    readTimeout,
    render() {},
    adopt(value) { snapshots.push(value.revision) },
    notice(message, failed) { if (failed) errors.push(message) }
  })
  ui.setActive(true)
  await tick()
  return { ui, snapshots, errors }
}

test('a delayed read cannot undo a command or block a newer observation', async () => {
  const waiting = Promise.withResolvers()
  const reads = [state(1), waiting.promise, state(3)]
  const { ui, snapshots } = await setup({
    snapshot: async () => reads.shift(),
    action: async (name, input) => {
      assert.equal(name, 'start')
      assert.equal(input.revision, 1)
      return state(2)
    }
  })
  const delayed = ui.observe()
  await ui.run('start', async send => { await send('start') })
  await ui.observe()
  waiting.resolve(state(1))
  await delayed
  assert.deepEqual(snapshots, [1,2,3])
  assert.equal(ui.value.revision, 3)
})

test('one write at a time, with a single follow-up read for repeated notifications', async () => {
  let reads = 0, actions = 0
  const waiting = Promise.withResolvers()
  const { ui, snapshots } = await setup({
    snapshot: async () => state(++reads),
    action: async () => { actions++; return waiting.promise }
  })
  const active = ui.run('save', async send => { await send('save') })
  await ui.run('stop', async send => { await send('stop') })
  await Promise.all([ui.observe(), ui.observe(), ui.observe()])
  assert.equal(reads, 1)
  waiting.resolve(state(2))
  await active
  await tick()
  assert.equal(actions, 1)
  assert.equal(reads, 2)
  assert.deepEqual(snapshots, [1,2,2])
})

test('a widget lock cancels the next step even when unlocked before the first action returns', async () => {
  let rev = 1
  const commands = []
  const waiting = Promise.withResolvers()
  const { ui, snapshots, errors } = await setup({
    snapshot: async () => state(rev),
    action: async name => { commands.push(name); return waiting.promise }
  })
  const active = ui.run('takeover', async send => {
    await send('takeover')
    await send('automatic', {enabled:true})
  })
  ui.setActive(false)
  ui.setActive(true)
  rev = 3
  waiting.resolve(state(2))
  await active
  await tick()
  assert.deepEqual(commands, ['takeover'])
  assert.deepEqual(snapshots, [1,3])
  assert.deepEqual(errors, [])
})

test('a failed second step keeps the first result and reloads authoritative state', async () => {
  const calls = []
  let rev = 1
  const { ui, snapshots, errors } = await setup({
    snapshot: async () => state(rev),
    action: async (name, input) => {
      calls.push([name, input.revision])
      if (name === 'automatic') {
        rev = 3
        throw Error('preference unavailable')
      }
      return state(2)
    }
  })
  await ui.run('restore', async send => {
    await send('restore')
    await send('automatic', { enabled: false })
  })
  await tick()
  assert.deepEqual(calls, [['restore',1],['automatic',2]])
  assert.deepEqual(snapshots, [1,2,3])
  assert.deepEqual(errors, ['preference unavailable'])
  assert.equal(ui.busy, '')
})

test('explicit cancellation blocks late success and never replays the mutating request',async () => {
  const hold = Promise.withResolvers()
  let signal, writes = 0
  const {ui,snapshots,errors} = await setup({
    snapshot: async ()=>state(1),
    action: async (name,input,scope)=>{ signal=scope; writes++;return hold.promise }
  })
  const running = ui.run('test',async send=>{ await send('test'); await send('takeover') })
  assert.equal(ui.cancellable,true)
  ui.cancel()
  assert.equal(signal.aborted,true)
  hold.resolve(state(2))
  await running
  await tick()
  assert.equal(writes,1)
  assert.ok(snapshots.every(s=>s===1))
  assert.equal(ui.value.revision,1)
  assert.equal(ui.cancellable,false)
  assert.equal(errors.length,0)
})

test('a lost first reply expires once, retries a read and ignores late success', async () => {
  const late = Promise.withResolvers(), signals = []
  const {ui, snapshots, errors} = await setup({
    snapshot(signal) {
      signals.push(signal)
      return signals.length === 1 ? late.promise : state(2)
    }
  }, 20)
  await new Promise(resolve => setTimeout(resolve,80))
  assert.equal(signals.length,2)
  assert.equal(signals[0].aborted,true)
  late.resolve(state(1))
  await tick()
  assert.deepEqual(snapshots,[2])
  assert.equal(ui.value.revision,2)
  assert.deepEqual(errors,[])
})

test('two lost replies show an error and manual refresh still works', async () => {
  let reads = 0
  const {ui, errors} = await setup({
    snapshot: () => ++reads < 3 ? new Promise(()=>{}) : state(3)
  }, 20)
  await new Promise(resolve => setTimeout(resolve,100))
  assert.equal(reads,2)
  assert.match(errors[0], /超时.*刷新/)
  assert.equal(ui.busy,'')
  await ui.run('refresh')
  assert.equal(ui.value.revision,3)
})

test('a covered page stops its read and cannot mutate until revalidated', async () => {
  let reads = 0, actions = 0, held
  const resume = Promise.withResolvers()
  const {ui, snapshots} = await setup({
    snapshot(signal) {
      if (++reads === 1) return state(1)
      if (reads === 2) { held = signal; return new Promise(()=>{}) }
      return resume.promise
    },
    action() { actions++; return state(4) }
  })
  const old = ui.observe()
  ui.setActive(false)
  assert.equal(held.aborted,true)
  await old
  await ui.observe()
  assert.equal(reads,2)
  ui.setActive(true)
  await ui.run('automatic',send=>send('automatic'))
  assert.equal(actions,0)
  resume.resolve(state(3))
  await tick()
  assert.deepEqual(snapshots,[1,3])
  await ui.run('automatic',async send=>{await send('automatic')})
  assert.equal(actions,1)
})
