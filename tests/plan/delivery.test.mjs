import assert from 'node:assert/strict'
import test from 'node:test'
import { createPlanStore } from '../../components/plan/client/plan-store.js'
import { anchorAt } from '../../components/plan/protocol.js'

const windowListeners = new Map()
const documentListeners = new Map()
function mockTarget(target) {
  return {
    hidden: false,
    addEventListener(type, listener) {
      if (!target.has(type)) target.set(type, new Set())
      target.get(type).add(listener)
    },
    removeEventListener(type, listener) { target.get(type)?.delete(listener) },
  }
}
globalThis.window = mockTarget(windowListeners)
globalThis.document = mockTarget(documentListeners)

const identity = { sessionId: 's', planId: crypto.randomUUID() }
const revA = 'a'.repeat(64)
const revB = 'b'.repeat(64)
const revC = 'c'.repeat(64)
const now = '2026-12-28T10:00:00.000Z'

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function snapshot(overrides = {}) {
  return {
    phase: 'pending_approval', planId: identity.planId, title: 'Plan', revision: revA, queued: null,
    submitted: false, exitReady: false, owner: identity.sessionId, active: false, outer: null,
    calls: [], queue: null, history: [], content: '# Plan\nalpha beta\n', path: 'C:\\plans\\s\\plan.md',
    diverged: false, version: 0, comments: [], instruction: '', valid: true, ...overrides,
  }
}

function comment(content, quote, body = 'note') {
  const start = content.indexOf(quote)
  assert.ok(start >= 0, `missing quote ${quote}`)
  return {
    id: crypto.randomUUID(), ...anchorAt(content, start, start + quote.length), body, status: 'open',
    createdAt: now, updatedAt: now,
  }
}

function feedback(base, overrides = {}) {
  return {
    schemaVersion: 1, planId: identity.planId, planRevision: base.revision, version: base.version + 1,
    comments: base.comments, instruction: base.instruction, updatedAt: now, ...overrides,
  }
}

function setup() {
  const calls = []
  let released = 0
  const send = payload => {
    const reply = deferred()
    calls.push({ payload, ...reply })
    return reply.promise
  }
  const store = createPlanStore(identity, send, () => { released++ })
  return { store, calls, released: () => released }
}

async function tick() {
  for (let i = 0; i < 4; i++) await Promise.resolve()
  await new Promise(resolve => setImmediate(resolve))
}

async function waitFor(predicate, label = 'condition') {
  for (let i = 0; i < 30; i++) {
    if (predicate()) return
    await tick()
  }
  throw new Error(`timed out waiting for ${label}`)
}

async function load(store, calls, value) {
  const pending = store.refresh()
  assert.equal(calls.at(-1).payload.action, 'snapshot')
  calls.at(-1).resolve(value)
  await pending
}

function saveCall(calls) {
  const call = calls.filter(item => item.payload.action === 'save').at(-1)
  assert.ok(call, 'save request not sent')
  return call
}

test('delayed instruction edits stay local, block approval, and save after the debounce', async t => {
  const { store, calls } = setup()
  t.after(() => store.dispose())
  const initial = snapshot()
  await load(store, calls, initial)

  store.change({ instruction: 'note' })
  assert.equal(store.snapshot().draft.instruction, 'note')
  assert.equal(calls.length, 1)
  await store.act('approve')
  assert.equal(calls.length, 1)

  await new Promise(resolve => setTimeout(resolve, 380))
  const save = saveCall(calls)
  assert.equal(save.payload.expectedVersion, 0)
  assert.equal(save.payload.revision, revA)
  assert.equal(save.payload.feedback.instruction, 'note')
  assert.equal(store.snapshot().saving, true)
  await store.act('approve')
  assert.equal(calls.length, 2)

  save.resolve(feedback(initial, { instruction: 'note' }))
  await waitFor(() => !store.snapshot().saving && store.snapshot().draft === null, 'instruction save')
  assert.equal(store.snapshot().saved.version, 1)
  assert.equal(store.snapshot().saved.instruction, 'note')
  assert.equal(store.snapshot().error, '')
})

test('edits made while a save is in flight are sent in order without being dropped', async t => {
  const { store, calls } = setup()
  t.after(() => store.dispose())
  const initial = snapshot()
  await load(store, calls, initial)

  const first = comment(initial.content, 'alpha', 'first')
  const second = comment(initial.content, 'beta', 'second')
  store.change({ comments: [first] })
  const firstSave = saveCall(calls)
  assert.equal(firstSave.payload.feedback.comments.length, 1)
  store.change({ instruction: 'during' })
  store.change({ comments: [first, second] })
  assert.equal(calls.filter(item => item.payload.action === 'save').length, 1)

  firstSave.resolve(feedback(initial, { version: 1, comments: [first] }))
  await waitFor(() => calls.filter(item => item.payload.action === 'save').length === 2, 'second save')
  const secondSave = saveCall(calls)
  assert.equal(secondSave.payload.expectedVersion, 1)
  assert.equal(secondSave.payload.feedback.instruction, 'during')
  assert.deepEqual(secondSave.payload.feedback.comments.map(item => item.id), [first.id, second.id])

  secondSave.resolve(feedback(initial, { version: 2, comments: [first, second], instruction: 'during' }))
  await waitFor(() => !store.snapshot().saving && store.snapshot().draft === null, 'concurrent save')
  assert.equal(store.snapshot().saved.version, 2)
  assert.equal(store.snapshot().saved.instruction, 'during')
  assert.deepEqual(store.snapshot().saved.comments.map(item => item.id), [first.id, second.id])
})

test('a 409 keeps the local draft, reanchors it to the newer text, and overwrite uses the latest version', async t => {
  const { store, calls } = setup()
  t.after(() => store.dispose())
  const initial = snapshot()
  await load(store, calls, initial)

  const local = comment(initial.content, 'beta', 'local note')
  store.change({ comments: [local] })
  const save = saveCall(calls)
  const newerContent = '# Plan\nchanged beta\n'
  const server = comment(newerContent, 'beta', 'server note')
  const latest = snapshot({ revision: revB, version: 2, content: newerContent, comments: [server], instruction: 'server' })
  save.reject(Object.assign(new Error('stale'), { code: 'stale', latest }))
  await waitFor(() => !store.snapshot().saving && store.snapshot().conflict, 'conflict')

  let state = store.snapshot()
  assert.equal(state.error, 'stale')
  assert.equal(state.saved.revision, revB)
  assert.equal(state.draft.instruction, '')
  assert.equal(state.draft.comments[0].body, 'local note')
  assert.equal(state.draft.comments[0].quote, 'beta')
  assert.equal(state.draft.comments[0].range.start, newerContent.indexOf('beta'))
  await store.save()
  await store.act('approve')
  assert.equal(calls.length, 2)

  store.retry()
  const retry = saveCall(calls)
  assert.equal(retry.payload.expectedVersion, 2)
  assert.equal(retry.payload.revision, revB)
  assert.equal(retry.payload.feedback.comments[0].body, 'local note')
  retry.resolve(feedback(latest, { version: 3, comments: state.draft.comments }))
  await waitFor(() => !store.snapshot().saving && !store.snapshot().conflict && store.snapshot().draft === null, 'overwrite')
  state = store.snapshot()
  assert.equal(state.saved.version, 3)
  assert.equal(state.saved.comments[0].body, 'local note')
  assert.equal(state.error, '')
})

test('an uncertain decision retry reuses its requestId and blocking sends only one request', async t => {
  const { store, calls } = setup()
  t.after(() => store.dispose())
  const initial = snapshot()
  await load(store, calls, initial)

  const first = store.act('approve')
  const action = calls.at(-1)
  assert.equal(action.payload.action, 'approve')
  const requestId = action.payload.requestId
  assert.match(requestId, /^[0-9a-f-]{36}$/)
  assert.equal(action.payload.revision, revA)
  assert.equal(action.payload.expectedVersion, 0)
  await store.act('approve')
  assert.equal(calls.length, 2)
  action.reject(new Error('offline'))
  await first
  assert.equal(store.snapshot().error, 'unknown')
  assert.equal(store.snapshot().sending, false)
  assert.equal(store.snapshot().saved.phase, 'pending_approval')

  const second = store.act('approve')
  assert.equal(calls.length, 3)
  assert.equal(calls.at(-1).payload.requestId, requestId)
  calls.at(-1).resolve({ requestId })
  await waitFor(() => calls.at(-1).payload.action === 'snapshot' && calls.length === 4, 'post-action snapshot')
  calls.at(-1).resolve(snapshot({ phase: 'approved_executing' }))
  await second
  assert.equal(store.snapshot().saved.phase, 'approved_executing')
  assert.equal(store.snapshot().error, '')
})

test('stale responses from before a decision are ignored and a fresh snapshot wins', async t => {
  const { store, calls } = setup()
  t.after(() => store.dispose())
  const initial = snapshot()
  await load(store, calls, initial)

  const staleRefresh = store.refresh()
  assert.equal(calls.length, 2)
  const action = store.act('approve')
  assert.equal(calls.length, 3)
  calls.at(-1).resolve({ requestId: calls.at(-1).payload.requestId })
  await tick()

  // Resolve the older snapshot with stale data after the action has advanced the generation.
  calls[1].resolve(snapshot())
  await waitFor(() => calls.length === 4, 'fresh snapshot')
  assert.equal(calls.at(-1).payload.action, 'snapshot')
  calls.at(-1).resolve(snapshot({ phase: 'approved_executing', revision: revB, content: '# New\n' }))
  await Promise.all([staleRefresh, action])
  assert.equal(store.snapshot().saved.phase, 'approved_executing')
  assert.equal(store.snapshot().saved.revision, revB)
})

test('a refresh requested during a save is deferred until the save completes', async t => {
  const { store, calls } = setup()
  t.after(() => store.dispose())
  const initial = snapshot()
  await load(store, calls, initial)
  const item = comment(initial.content, 'alpha')
  store.change({ comments: [item] })
  const save = saveCall(calls)
  const requested = store.refresh(true)
  assert.equal(calls.filter(call => call.payload.action === 'snapshot').length, 1)
  save.resolve(feedback(initial, { comments: [item] }))
  await requested
  await waitFor(() => calls.filter(call => call.payload.action === 'snapshot').length === 2, 'deferred refresh')
  calls.at(-1).resolve(snapshot({ version: 2, comments: [item] }))
  await waitFor(() => store.snapshot().saved.version === 2, 'deferred snapshot')
})

test('subscriptions release on the last unsubscribe and disposed stores ignore late responses', async t => {
  const { store, calls, released } = setup()
  t.after(() => store.dispose())
  let notifications = 0
  const first = store.subscribe(() => { notifications++ })
  const second = store.subscribe(() => { notifications++ })
  const pending = store.refresh()
  assert.equal(calls.length, 1)
  first()
  assert.equal(released(), 0)
  second()
  await tick()
  assert.equal(released(), 1)
  store.dispose()
  assert.equal(windowListeners.get('focus')?.size ?? 0, 0)
  assert.equal(documentListeners.get('visibilitychange')?.size ?? 0, 0)
  calls.at(-1).resolve(snapshot())
  await pending
  await tick()
  assert.equal(notifications, 0)
  assert.equal(store.snapshot().saved, null)

  const next = setup()
  t.after(() => next.store.dispose())
  const unsub = next.store.subscribe(() => {})
  const waiting = next.store.refresh()
  next.store.dispose()
  next.calls.at(-1).resolve(snapshot())
  await waiting
  await tick()
  assert.equal(next.store.snapshot().saved, null)
  unsub()
  assert.equal(next.released(), 0)
})
