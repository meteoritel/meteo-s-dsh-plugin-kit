import assert from 'node:assert/strict'
import test from 'node:test'
import { projection } from '../../components/plan/projection.js'

const planId = crypto.randomUUID()
const sessionId = 's'
const rev = n => n.toString(16).padStart(64, 'a')
const receipt = (operation, revision, overrides = {}) => ({
  sessionId, planId, revision, title: 'Plan', operation, ...overrides,
})
const writeCall = id => ({ type: 'tool/call', data: { name: 'plan_file_write', arguments: '{}', turn: 1, callId: id } })
const editCall = id => ({ type: 'tool/call', data: { name: 'plan_file_edit', arguments: '{}', turn: 1, callId: id } })
const submitCall = id => ({ type: 'tool/call', data: { name: 'plan_file_submit', arguments: '{}', turn: 1, callId: id } })
const toolResult = (id, value, { error = false, meta = true } = {}) => ({
  type: 'tool/result',
  data: {
    message: { source: { kind: 'tool', callId: id }, toolCallId: id, content: value === undefined ? [] : [{ type: 'text', text: 'ok' }], isError: error },
    ...(meta && value !== undefined ? { meta: { meteoPlanFile: value } } : {}),
  },
})
const nestedStart = (name, subCallId = 'sub') => ({
  type: 'tool/ptc-dispatch-start', data: { name, subCallId, rootCallId: 'root', parentCallId: 'root', arguments: '{}' },
})
const nestedResult = (name, value, { error = false, subCallId = 'sub', rootCallId = 'root', meta = true } = {}) => ({
  type: 'tool/ptc-dispatch',
  data: { name, subCallId, rootCallId, parentCallId: rootCallId, isError: error, content: [],
    ...(meta && value !== undefined ? { meta: { meteoPlanFile: value } } : {}) },
})
const outerResult = (error = false) => toolResult('root', undefined, { error, meta: false })
const mode = active => ({ type: 'plan/mode', data: { active } })
const turnEnd = (kind = 'completed') => ({ type: 'turn/end', data: { turn: 1, reason: { kind } } })
const packet = (decision, overrides = {}) => ({
  requestId: crypto.randomUUID(), planId, revision: rev(2), version: 0,
  title: 'Plan', decision, implicit: false, comments: [], instruction: '', ...overrides,
})
const decisionMessage = (id, value, text = '[Plan Review: Notice]') => ({
  id, role: 'user', source: { kind: 'meteo-plan', form: 'notice', summary: 'decision', decision: value },
  content: [{ type: 'text', text }],
})
const insert = (message, { target = 'next-step', start = 0, inserted = [message], removedCount, outcome } = {}) => ({
  type: 'agent/inbox/spliced',
  data: { target, start, inserted, ...(removedCount === undefined ? {} : { removedCount }), ...(outcome === undefined ? {} : { outcome }) },
})
const admit = message => ({ type: 'user/message', data: message })
const write = (id = 'w', revision = rev(1)) => [writeCall(id), toolResult(id, receipt('plan_file_write', revision))]
const edit = (id = 'e', revision = rev(2)) => [editCall(id), toolResult(id, receipt('plan_file_edit', revision))]
const submit = (id = 's', revision = rev(2)) => [submitCall(id), toolResult(id, receipt('plan_file_submit', revision))]

function replay(events, { roundTrip = true } = {}) {
  let state = projection.init({ id: sessionId, agentPreset: 'standard' })
  for (const [index, event] of events.entries()) {
    state = projection.apply(state, { ...event, seq: index + 1 })
    if (roundTrip) {
      const parsed = projection.stateSchema.parse(JSON.parse(JSON.stringify(state)))
      projection.wire.viewSchema.parse(projection.wire.view(parsed))
      state = parsed
    }
  }
  const view = projection.wire.viewSchema.parse(projection.wire.view(state))
  assert.doesNotMatch(JSON.stringify(view), /entered|directive|history|queueAt|queuedAt|comments|instruction/)
  return { state, view }
}

function pendingEvents(revision = rev(2)) {
  return [mode(true), ...write('w', rev(1)), ...edit('e', revision), ...submit('s', revision), turnEnd(), mode(false)]
}

function pending(events = [], revision = rev(2)) {
  return replay([...pendingEvents(revision), ...events])
}

test('state and wire round-trip through JSON at every prefix without leaking internals', () => {
  const events = [
    mode(true), ...write('w', rev(1)), ...edit('e', rev(2)), ...submit('s', rev(2)),
    turnEnd(), mode(false), insert(decisionMessage('m', packet('approve'))),
  ]
  let state = projection.init({ id: sessionId, agentPreset: 'standard' })
  assert.equal(projection.wire.summary, false)
  for (const [index, event] of events.entries()) {
    state = projection.apply(state, { ...event, seq: index + 1 })
    const parsed = projection.stateSchema.parse(JSON.parse(JSON.stringify(state)))
    assert.deepEqual(parsed, state)
    const wire = projection.wire.viewSchema.parse(projection.wire.view(parsed))
    assert.deepEqual(Object.keys(wire).sort(), ['exitReady', 'phase', 'planId', 'previous', 'queued', 'revision', 'submitted', 'title', 'turn'])
  }
  assert.equal(state.view.queued, state.queue.requestId)
})

test('old exit_plan_mode logs and unrelated events never publish a plan card', () => {
  const state = projection.init({ id: sessionId, agentPreset: 'standard' })
  const old = [
    mode(true),
    { type: 'tool/call', data: { name: 'exit_plan_mode', arguments: JSON.stringify({ plan: '# Old' }), turn: 1, callId: 'old' } },
    { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'old' }, toolCallId: 'old',
      content: [{ type: 'text', text: '{"approved":true}' }], isError: false } } },
    turnEnd(), mode(false),
  ]
  let next = state
  for (const event of old) {
    next = projection.apply(next, event)
    assert.equal(next.view.planId, null)
    assert.ok(next.view.phase === 'withdrawn' || next.view.phase === 'drafting')
  }
  assert.equal(next.view.phase, 'withdrawn')
  assert.equal(projection.apply(state, { type: 'step/start' }), state)
  assert.equal(projection.apply(state, { type: 'tool/call', data: { name: 'plan_file_write', callId: 'x' } }), state)
})

test('write, edit and submit advance only on successful matching results and exit on an idle completed turn', () => {
  let result = replay([mode(true)])
  assert.equal(result.view.phase, 'drafting')
  assert.equal(result.view.planId, null)
  let state = projection.apply(result.state, { ...writeCall('bad'), seq: 1 })
  state = projection.apply(state, { ...toolResult('bad', undefined, { error: true }), seq: 2 })
  assert.equal(state.view.planId, null)
  assert.equal(state.calls.length, 0)

  result = replay([mode(true), ...write('w', rev(1))])
  assert.equal(result.view.planId, planId)
  assert.equal(result.view.revision, rev(1))
  assert.equal(result.view.title, 'Plan')
  result = replay([mode(true), ...write('w', rev(1)), ...edit('e', rev(2))])
  assert.equal(result.view.revision, rev(2))
  result = replay([mode(true), ...write('w', rev(1)), ...edit('e', rev(2)), ...submit('s', rev(2))])
  assert.equal(result.view.submitted, true)
  assert.equal(result.view.exitReady, false)
  assert.equal(result.view.phase, 'drafting')
  result = replay([mode(true), ...write('w', rev(1)), ...edit('e', rev(2)), ...submit('s', rev(2)), turnEnd()])
  assert.equal(result.view.exitReady, true)
  result = pending()
  assert.equal(result.view.phase, 'pending_approval')
  assert.equal(result.view.submitted, false)
  assert.equal(result.view.exitReady, false)
  assert.equal(result.view.planId, planId)
  assert.equal(result.view.revision, rev(2))
  assert.equal(result.view.turn, 1)
})

test('failed, mismatched or aborted submissions never become ready for approval', () => {
  const base = [mode(true), ...write('w', rev(1)), ...edit('e', rev(2))]
  for (const events of [
    [...base, submitCall('s'), toolResult('s', undefined, { error: true, meta: false }), turnEnd(), mode(false)],
    [...base, submitCall('s'), toolResult('s', receipt('plan_file_write', rev(2))), turnEnd(), mode(false)],
    [...base, submitCall('s'), toolResult('s', receipt('plan_file_submit', rev(2), { planId: crypto.randomUUID() })), turnEnd(), mode(false)],
    [...base, submitCall('s'), turnEnd('aborted'), mode(false)],
  ]) {
    const { view } = replay(events)
    assert.notEqual(view.phase, 'pending_approval')
    assert.equal(view.exitReady, false)
    assert.ok(view.phase === 'withdrawn' || view.phase === 'drafting')
  }
  const missing = replay([mode(true), ...write('w', rev(1)), submitCall('s'), toolResult('s', receipt('plan_file_submit', rev(2)), { meta: false })])
  assert.equal(missing.view.submitted, false)
})

test('PTC submits follow the outer program and retain only the joined successful result', () => {
  const base = [mode(true), nestedStart('plan_file_write', 'w'),
    nestedResult('plan_file_write', receipt('plan_file_write', rev(1)), { subCallId: 'w' })]
  const submitted = [...base, nestedStart('plan_file_submit'), nestedResult('plan_file_submit', receipt('plan_file_submit', rev(2)))]
  let result = replay(submitted)
  assert.equal(result.view.submitted, true)
  assert.equal(result.state.outer, 'root')

  result = replay([...submitted, outerResult(true), turnEnd(), mode(false)])
  assert.equal(result.state.outer, null)
  assert.equal(result.view.submitted, false)
  assert.equal(result.view.exitReady, false)
  assert.equal(result.view.phase, 'withdrawn')

  result = replay([...submitted, outerResult(false), turnEnd(), mode(false)])
  assert.equal(result.view.phase, 'pending_approval')
  assert.equal(result.view.exitReady, false)

  const wrongRoot = [...base, nestedStart('plan_file_submit'),
    nestedResult('plan_file_submit', receipt('plan_file_submit', rev(2)), { rootCallId: 'other' }), outerResult(false), turnEnd()]
  assert.equal(replay(wrongRoot).view.submitted, false)
  const wrongName = [...base, nestedStart('plan_file_submit'),
    nestedResult('plan_file_write', receipt('plan_file_submit', rev(2))), outerResult(false), turnEnd()]
  assert.equal(replay(wrongName).view.submitted, false)
})

test('explicit revise is queued only in active plan mode and moves to revision_requested on admission', () => {
  const revise = decisionMessage('revise-1', packet('revise', { revision: rev(2) }))
  let { state, view } = pending([mode(true), insert(revise)])
  const requestId = state.queue.requestId
  assert.equal(view.queued, requestId)
  assert.equal(view.phase, 'drafting')
  // A claim removes the message from the inbox without canceling it.
  state = projection.apply(state, { ...insert(revise, { removedCount: 1 }), seq: 30 })
  assert.equal(state.queue.requestId, requestId)
  state = projection.apply(state, { ...admit(revise), seq: 31 })
  assert.equal(state.queue, null)
  assert.equal(state.queuedAt, null)
  assert.equal(state.view.queued, null)
  assert.equal(state.view.phase, 'revision_requested')
  assert.equal(state.view.revision, rev(2))
  assert.equal(state.history.length, 1)
  assert.equal(projection.apply(state, { ...admit(revise), seq: 32 }).history.length, 1)
})

test('ordinary messages shift queue positions, while cancellation and unadmitted claims clear them', () => {
  const revise = decisionMessage('revise-2', packet('revise', { revision: rev(2) }))
  const other = { id: 'other', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'keep' }] }
  let { state } = pending([mode(true), insert(other), insert(revise, { start: 1 })])
  const requestId = state.queue.requestId
  assert.deepEqual(state.queuedAt, { target: 'next-step', index: 1 })
  assert.equal(state.view.queued, requestId)

  state = projection.apply(state, { ...insert(other, { start: 0, inserted: [], removedCount: 1, outcome: 'canceled' }), seq: 30 })
  assert.equal(state.view.queued, requestId)
  assert.deepEqual(state.queuedAt, { target: 'next-step', index: 0 })
  state = projection.apply(state, { ...insert(revise, { start: 0, inserted: [], removedCount: 1, outcome: 'canceled' }), seq: 31 })
  assert.equal(state.queue, null)
  assert.equal(state.queuedAt, null)
  assert.equal(state.view.queued, null)
  assert.equal(state.view.phase, 'drafting')

  let claimed = pending([mode(true), insert(revise)]).state
  claimed = projection.apply(claimed, { ...insert(revise, { start: 0, inserted: [], removedCount: 1 }), seq: 30 })
  assert.equal(claimed.queue.requestId, requestId)
  assert.equal(claimed.queuedAt, null)
  // An interrupted claim can return the same notice to next-turn and be canceled there.
  claimed = projection.apply(claimed, { ...insert(revise, { target: 'next-turn', start: 0 }), seq: 31 })
  assert.deepEqual(claimed.queuedAt, { target: 'next-turn', index: 0 })
  claimed = projection.apply(claimed, { ...insert(revise, { target: 'next-turn', start: 0, inserted: [], removedCount: 1, outcome: 'canceled' }), seq: 32 })
  assert.equal(claimed.queue, null)
  assert.equal(claimed.view.queued, null)

  let lost = pending([mode(true), insert(revise)]).state
  lost = projection.apply(lost, { ...insert(revise, { start: 0, inserted: [], removedCount: 1 }), seq: 30 })
  lost = projection.apply(lost, { ...turnEnd('aborted'), seq: 31 })
  assert.equal(lost.queue, null)
  assert.equal(lost.view.queued, null)
  assert.equal(lost.history.length, 0)
})

test('explicit approval queues while pending and requires a matching admission', () => {
  const approve = decisionMessage('approve-1', packet('approve', { revision: rev(2), title: 'Approved title' }))
  const { state } = pending([insert(approve)])
  assert.equal(state.view.phase, 'pending_approval')
  assert.equal(state.view.queued, state.queue.requestId)
  const claimed = projection.apply(state, { ...insert(approve, { start: 0, inserted: [], removedCount: 1 }), seq: 30 })
  assert.equal(claimed.view.phase, 'pending_approval')
  const admitted = projection.apply(claimed, { ...admit(approve), seq: 31 })
  assert.equal(admitted.view.phase, 'approved_executing')
  assert.equal(admitted.view.title, 'Approved title')
  assert.equal(admitted.view.turn, 1)
  assert.equal(admitted.view.queued, null)
  assert.equal(admitted.history.length, 1)
  const ended = projection.apply(admitted, { ...turnEnd('error'), seq: 32 })
  assert.equal(ended.view.phase, 'execution_ended')
  assert.equal(ended.view.turn, 1)

  const wrong = decisionMessage('approve-2', packet('approve', { requestId: crypto.randomUUID(), revision: rev(2) }))
  const mismatch = replay([...pendingEvents(), insert(approve), admit(wrong)])
  assert.equal(mismatch.view.phase, 'pending_approval')
  assert.equal(mismatch.view.queued, mismatch.state.queue.requestId)
})

test('implicit approval admits only a pending approving notice without a queued explicit decision', () => {
  const implicit = decisionMessage('implicit', packet('approve', { implicit: true, revision: rev(2) }))
  const base = pendingEvents()
  let { state, view } = replay([...base, admit(implicit)])
  assert.equal(view.phase, 'approved_executing')
  assert.equal(view.queued, null)
  assert.equal(state.history.at(-1).implicit, true)
  assert.equal(replay([...base, admit(decisionMessage('bad', packet('revise', { implicit: true })))]).view.phase, 'pending_approval')
  assert.equal(replay([...base, mode(true), admit(decisionMessage('ri', packet('revise', { implicit: true })))]).view.phase, 'drafting')
  const explicit = decisionMessage('explicit', packet('approve'))
  assert.equal(replay([...base, insert(explicit), admit(implicit)]).view.phase, 'pending_approval')
})

test('manual mode changes withdraw or resume the same plan and a pinned plan starts a fresh cycle', () => {
  const created = pendingEvents()
  const initialState = projection.init({ id: sessionId, agentPreset: 'standard' })
  assert.equal(initialState.entered, false)
  let { state: enteredState, view } = replay(created)
  assert.equal(enteredState.entered, true)
  assert.equal(view.phase, 'pending_approval')
  ;({ state: enteredState, view } = replay([...created, mode(true)]))
  assert.equal(enteredState.entered, true)
  assert.equal(view.phase, 'drafting')
  assert.deepEqual(view.previous, {})
  assert.equal(view.planId, planId)
  assert.equal(view.revision, rev(2))
  assert.equal(view.turn, null)
  ;({ state: enteredState, view } = replay([...created, mode(true), mode(false)]))
  assert.equal(enteredState.entered, true)
  assert.equal(view.phase, 'withdrawn')
  assert.equal(view.planId, planId)
  ;({ view } = replay([...created, mode(true), mode(false), mode(true)]))
  assert.equal(view.phase, 'drafting')
  assert.equal(view.planId, planId)
  const approved = decisionMessage('a', packet('approve', { revision: rev(2), implicit: true }))
  ;({ state: enteredState, view } = replay([...created, admit(approved), turnEnd()]))
  assert.equal(enteredState.entered, true)
  assert.equal(view.phase, 'execution_ended')
  const next = replay([...created, admit(approved), turnEnd(), mode(true)])
  assert.equal(next.state.entered, true)
  assert.equal(next.view.phase, 'drafting')
  assert.equal(next.view.planId, null)
  assert.equal(next.view.revision, null)
  assert.equal(next.state.history.length, 0)
  assert.equal(next.view.previous[1].planId, planId)
  assert.equal(next.view.previous[1].phase, 'execution_ended')
  assert.equal(next.view.previous[1].title, 'Plan')
  assert.equal(next.view.previous[1].revision, rev(2))
  assert.equal(next.state.previousReviews[planId].history.length, 1)
})

test('malformed or spoofed decision notices are ignored', () => {
  const base = pendingEvents()
  const valid = packet('approve')
  for (const message of [
    { ...decisionMessage('m', valid), source: { kind: 'user', form: 'notice', summary: 'x', decision: valid } },
    { ...decisionMessage('m', valid), source: { kind: 'meteo-plan', form: 'snapshot', summary: 'x', decision: valid } },
    { ...decisionMessage('m', valid), source: { kind: 'meteo-plan', form: 'notice', summary: 'x' } },
    { ...decisionMessage('m', valid), content: [] },
    decisionMessage('m', valid, '   '),
    decisionMessage('m', { ...valid, decision: 'dismiss' }),
    decisionMessage('m', { ...valid, requestId: 'not-a-uuid' }),
    decisionMessage('m', { ...valid, title: 7 }),
    decisionMessage('m', { ...valid, extra: true }),
  ]) {
    assert.equal(replay([...base, insert(message)]).view.queued, null)
    assert.equal(replay([...base, admit(message)]).view.phase, 'pending_approval')
  }
})
