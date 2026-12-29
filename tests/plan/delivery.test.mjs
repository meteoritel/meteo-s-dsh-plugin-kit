import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createPlanStore } from '../../components/plan/client/plan-store.js'
import { makeComment } from './comment.mjs'

const identity = { sessionId: 's', planId: crypto.randomUUID() }
const revA = 'a'.repeat(64)
const revB = 'b'.repeat(64)
const initial = {
  phase: 'pending_approval', planId: identity.planId, title: 'Plan', revision: revA, queued: null,
  content: '# Plan\nalpha beta\n', diverged: false, exitReady: false, version: 0, comments: [], instruction: '', valid: true,
}

async function setup(t, onRelease) {
  const requests = []
  const store = createPlanStore(identity, payload => {
    const reply = Promise.withResolvers()
    requests.push({ payload, ...reply })
    return reply.promise
  }, onRelease)
  t.after(() => store.dispose())

  function take(action) {
    const request = requests.shift()
    assert.equal(request?.payload.action, action)
    return request
  }

  const pending = store.refresh()
  take('snapshot').resolve(initial)
  await pending
  return { store, requests, take }
}

test('instruction edits reset the debounce and block approval until saved', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { store, requests, take } = await setup(t)
  store.change({ instruction: 'draft' })
  t.mock.timers.tick(200)
  store.change({ instruction: 'note' })
  t.mock.timers.tick(200)
  assert.equal(store.snapshot().draft.instruction, 'note')
  await store.act('approve')
  assert.deepEqual(requests, [])

  t.mock.timers.tick(200)
  const save = take('save')
  assert.deepEqual(save.payload, {
    ...identity, action: 'save', expectedVersion: 0, revision: revA, feedback: { instruction: 'note', comments: [] },
  })
  assert.equal(store.snapshot().saving, true)
  await store.act('approve')
  assert.deepEqual(requests, [])
  save.resolve({ version: 1, instruction: 'note', comments: [] })
  await setImmediate()
  assert.deepEqual(store.snapshot().saved, { ...initial, version: 1, instruction: 'note' })
  assert.equal(store.snapshot().draft, null)
  assert.equal(store.snapshot().saving, false)
})

test('edits during a save are coalesced and sent against the acknowledged version', async t => {
  const { store, requests, take } = await setup(t)
  const first = makeComment(initial.content, 'alpha', 'first')
  const second = makeComment(initial.content, 'beta', 'second')
  store.change({ comments: [first] })
  const firstSave = take('save')
  assert.deepEqual(firstSave.payload.feedback, { instruction: '', comments: [first] })
  store.change({ instruction: 'during' })
  store.change({ comments: [first, second] })
  assert.deepEqual(requests, [])

  firstSave.resolve({ version: 1, comments: [first], instruction: '' })
  await setImmediate()
  const secondSave = take('save')
  const edits = { comments: [first, second], instruction: 'during' }
  assert.equal(secondSave.payload.expectedVersion, 1)
  assert.deepEqual(secondSave.payload.feedback, edits)
  secondSave.resolve({ version: 2, ...edits })
  await setImmediate()
  assert.deepEqual(store.snapshot().saved, { ...initial, version: 2, ...edits })
  assert.equal(store.snapshot().draft, null)
  assert.deepEqual(requests, [])
})

test('a stale save preserves and reanchors the local draft until explicit overwrite', async t => {
  const { store, requests, take } = await setup(t)
  const local = makeComment(initial.content, 'beta', 'local note')
  store.change({ comments: [local] })
  const content = '# Plan\nchanged beta\n'
  const latest = {
    ...initial, revision: revB, version: 2, content,
    comments: [makeComment(content, 'beta', 'server note')], instruction: 'server',
  }
  take('save').reject(Object.assign(new Error('stale'), { code: 'stale', latest }))
  await setImmediate()

  const state = store.snapshot()
  assert.equal(state.conflict, true)
  assert.equal(state.error, 'stale')
  assert.deepEqual(state.saved, latest)
  assert.equal(state.draft.instruction, '')
  const [moved] = state.draft.comments
  assert.equal(moved.id, local.id)
  assert.equal(moved.body, 'local note')
  assert.equal(moved.quote, 'beta')
  assert.equal(moved.range.start, 15)
  await store.save()
  await store.act('approve')
  assert.deepEqual(requests, [])

  const pending = store.retry()
  const retry = take('save')
  assert.equal(retry.payload.expectedVersion, 2)
  assert.equal(retry.payload.revision, revB)
  assert.deepEqual(retry.payload.feedback, { comments: [moved], instruction: '' })
  retry.resolve({ version: 3, comments: [moved], instruction: '' })
  await pending
  const after = store.snapshot()
  assert.equal(after.saved.version, 3)
  assert.deepEqual(after.saved.comments, [moved])
  assert.equal(after.conflict, false)
  assert.equal(after.draft, null)
  assert.equal(after.error, '')
})

test('approval blocks double submits and retries uncertain delivery with the same request ID', async t => {
  const { store, requests, take } = await setup(t)
  const first = store.act('approve')
  const action = take('approve')
  const { requestId } = action.payload
  assert.match(requestId, /^[0-9a-f-]{36}$/)
  assert.deepEqual(action.payload, { ...identity, action: 'approve', requestId, revision: revA, expectedVersion: 0 })
  await store.act('approve')
  assert.deepEqual(requests, [])
  action.reject(new Error('offline'))
  await first
  assert.equal(store.snapshot().error, 'unknown')
  assert.equal(store.snapshot().sending, false)
  assert.equal(store.snapshot().saved.phase, 'pending_approval')

  const second = store.act('approve')
  const retry = take('approve')
  assert.deepEqual(retry.payload, action.payload)
  retry.resolve({ requestId })
  await setImmediate()
  take('snapshot').resolve({ ...initial, phase: 'approved_executing' })
  await second
  assert.equal(store.snapshot().saved.phase, 'approved_executing')
  assert.equal(store.snapshot().error, '')
})

test('a snapshot started before approval is never published, even while the new snapshot loads', async t => {
  const { store, take } = await setup(t)
  const staleRefresh = store.refresh()
  const stale = take('snapshot')
  const action = store.act('approve')
  const approval = take('approve')
  approval.resolve({ requestId: approval.payload.requestId })
  await setImmediate()
  stale.resolve({ ...initial, title: 'Stale' })
  await setImmediate()
  assert.equal(store.snapshot().saved.title, 'Plan')
  take('snapshot').resolve({ ...initial, phase: 'approved_executing', revision: revB, title: 'New' })
  await Promise.all([staleRefresh, action])
  assert.equal(store.snapshot().saved.phase, 'approved_executing')
  assert.equal(store.snapshot().saved.title, 'New')
  assert.equal(store.snapshot().saved.revision, revB)
})

test('a light refresh during a save waits for the committed feedback version', async t => {
  const { store, requests, take } = await setup(t)
  const item = makeComment(initial.content, 'alpha', 'new note')
  store.change({ comments: [item] })
  const save = take('save')
  await store.refresh(true)
  assert.deepEqual(requests, [])
  save.resolve({ version: 1, comments: [item], instruction: '' })
  await setImmediate()
  const refresh = take('snapshot')
  assert.deepEqual(refresh.payload.known, { revision: revA, version: 1, phase: 'pending_approval', queued: null })
  refresh.resolve({ ...initial, version: 2, comments: [item] })
  await setImmediate()
  assert.equal(store.snapshot().saved.version, 2)
})

test('only the last unsubscribe releases the shared store and disposal ignores late responses', async t => {
  let released = 0
  const { store, take } = await setup(t, () => { released++ })
  const observed = []
  const first = store.subscribe(() => assert.fail('unsubscribed observer was notified'))
  const second = store.subscribe(() => observed.push(store.snapshot().saved.version))
  first()
  const update = store.refresh()
  take('snapshot').resolve({ ...initial, version: 1 })
  await update
  assert.deepEqual(observed, [1])
  assert.equal(released, 0)

  const pending = store.refresh()
  second()
  await setImmediate()
  assert.equal(released, 1)
  store.dispose()
  take('snapshot').resolve({ ...initial, version: 2 })
  await pending
  assert.deepEqual(observed, [1])
  assert.equal(store.snapshot().saved.version, 1)
})
