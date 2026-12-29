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

const written = [mode(true), writeCall('w'), toolResult('w', receipt('plan_file_write', rev(1)))]
const edited = [...written, editCall('e'), toolResult('e', receipt('plan_file_edit', rev(2)))]
const submitted = [...edited, submitCall('s'), toolResult('s', receipt('plan_file_submit', rev(2)))]
const pending = [...submitted, turnEnd(), mode(false)]

function replay(events) {
  const initial = projection.init({ id: sessionId, agentPreset: 'standard' })
  return events.reduce((state, event, index) => projection.apply(state, { ...event, seq: index + 1 }), initial)
}

test('persisted review state survives every restart without exposing private feedback on the wire', () => {
  const approval = packet('approve', { instruction: 'Private note' })
  const notice = decisionMessage('m', approval)
  const events = [...pending, insert(notice), admit(notice)]
  let state = projection.init({ id: sessionId, agentPreset: 'standard' })
  for (const [index, event] of events.entries()) {
    const next = projection.apply(state, { ...event, seq: index + 1 })
    state = projection.stateSchema.parse(JSON.parse(JSON.stringify(next)))
    assert.deepEqual(state, next)
    const view = projection.wire.view(state)
    assert.deepEqual(projection.wire.viewSchema.parse(view), view)
    assert.doesNotMatch(JSON.stringify(view), /Private note|history|queuedAt|comments|instruction|owner/)
  }
  assert.deepEqual(state.history, [approval])
  assert.deepEqual(projection.wire.view(state), {
    phase: 'approved_executing', planId, title: 'Plan', revision: rev(2), queued: null,
    submitted: false, exitReady: false, turn: 1, previous: {},
  })
})

test('legacy exit_plan_mode logs and calls outside planning cannot publish a plan', () => {
  const state = replay([
    mode(true),
    { type: 'tool/call', data: { name: 'exit_plan_mode', arguments: JSON.stringify({ plan: '# Old' }), turn: 1, callId: 'old' } },
    { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'old' }, toolCallId: 'old',
      content: [{ type: 'text', text: '{"approved":true}' }], isError: false } } },
    turnEnd(), mode(false), writeCall('x'), toolResult('x', receipt('plan_file_write', rev(1))),
  ])
  assert.equal(state.view.planId, null)
  assert.equal(state.view.phase, 'withdrawn')
  assert.equal(state.view.turn, null)
})

test('write and edit update the draft; submission needs both turn completion and mode exit', () => {
  const failed = replay([mode(true), writeCall('bad'), toolResult('bad', undefined, { error: true })])
  assert.equal(failed.view.phase, 'drafting')
  assert.equal(failed.view.planId, null)
  const draft = replay(written).view
  assert.equal(draft.planId, planId)
  assert.equal(draft.revision, rev(1))
  assert.equal(draft.title, 'Plan')
  assert.equal(replay(edited).view.revision, rev(2))
  const sealed = replay(submitted).view
  assert.equal(sealed.submitted, true)
  assert.equal(sealed.exitReady, false)
  assert.equal(sealed.phase, 'drafting')
  assert.equal(replay([...submitted, turnEnd()]).view.exitReady, true)
  assert.deepEqual(replay(pending).view, {
    phase: 'pending_approval', planId, revision: rev(2), title: 'Plan', turn: 1, previous: {},
    queued: null, submitted: false, exitReady: false,
  })
})

test('failed, mismatched or aborted submissions never become ready for approval', () => {
  for (const result of [
    toolResult('s', undefined, { error: true }),
    toolResult('s', receipt('plan_file_submit', rev(2)), { meta: false }),
    toolResult('s', receipt('plan_file_write', rev(2))),
    toolResult('s', receipt('plan_file_submit', rev(2), { planId: crypto.randomUUID() })),
  ]) {
    const { view } = replay([...edited, submitCall('s'), result, turnEnd(), mode(false)])
    assert.equal(view.phase, 'withdrawn')
    assert.equal(view.turn, null)
  }
  const aborted = replay([...submitted, turnEnd('aborted'), mode(false)])
  assert.equal(aborted.view.phase, 'withdrawn')
  assert.equal(aborted.view.turn, null)
})

test('PTC submission requires a matching nested result and successful outer completion', () => {
  const base = [mode(true), nestedStart('plan_file_write', 'w'),
    nestedResult('plan_file_write', receipt('plan_file_write', rev(1)), { subCallId: 'w' }),
    nestedStart('plan_file_submit')]
  const result = receipt('plan_file_submit', rev(2))
  const nested = nestedResult('plan_file_submit', result)
  for (const outcome of [
    [nested, outerResult(true)],
    [nested],
    [nestedResult('plan_file_submit', result, { rootCallId: 'other' }), outerResult()],
    [nestedResult('plan_file_write', result), outerResult()],
  ]) {
    const { view } = replay([...base, ...outcome, turnEnd(), mode(false)])
    assert.equal(view.phase, 'withdrawn')
    assert.equal(view.turn, null)
  }
  const { view } = replay([...base, nested, outerResult(), turnEnd(), mode(false)])
  assert.equal(view.phase, 'pending_approval')
  assert.equal(view.revision, rev(2))
})

test('revision requests require active planning and are admitted only once', () => {
  const decision = packet('revise')
  const revise = decisionMessage('revise-1', decision)
  assert.equal(replay([...pending, insert(revise)]).view.queued, null)
  const queued = [...pending, mode(true), insert(revise)]
  assert.equal(replay(queued).view.queued, decision.requestId)
  const accepted = replay([...queued, admit(revise), admit(revise)])
  assert.equal(accepted.view.queued, null)
  assert.equal(accepted.view.phase, 'revision_requested')
  assert.equal(accepted.view.revision, rev(2))
  assert.deepEqual(accepted.history, [decision])
})

test('removing an earlier message shifts the position of the cancelable decision', () => {
  const decision = packet('revise')
  const revise = decisionMessage('revise-2', decision)
  const other = { id: 'other', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'keep' }] }
  const cancelFirst = insert(null, { inserted: [], removedCount: 1, outcome: 'canceled' })
  const shifted = [...pending, mode(true), insert(other), insert(revise, { start: 1 }), cancelFirst]
  assert.equal(replay(shifted).view.queued, decision.requestId)
  const canceled = replay([...shifted, cancelFirst, admit(revise)])
  assert.equal(canceled.view.queued, null)
  assert.equal(canceled.view.phase, 'drafting')
  assert.deepEqual(canceled.history, [])
})

const claim = insert(null, { inserted: [], removedCount: 1 })

test('an unadmitted claim can be requeued and canceled, or discarded at turn end', () => {
  const decision = packet('revise')
  const revise = decisionMessage('claim', decision)
  const claimed = [...pending, mode(true), insert(revise), claim]
  assert.equal(replay(claimed).view.queued, decision.requestId)
  const requeue = insert(revise, { target: 'next-turn' })
  const cancel = insert(null, { target: 'next-turn', inserted: [], removedCount: 1, outcome: 'canceled' })
  for (const outcome of [[requeue, cancel], [turnEnd('aborted')]]) {
    const lost = replay([...claimed, ...outcome, admit(revise)])
    assert.equal(lost.view.queued, null)
    assert.equal(lost.view.phase, 'drafting')
    assert.deepEqual(lost.history, [])
  }
})

test('explicit approval admits only the matching queued request and preserves its submission turn', () => {
  const decision = packet('approve', { title: 'Approved title' })
  const approve = decisionMessage('approve-1', decision)
  const claimed = [...pending, insert(approve), claim]
  const wrong = decisionMessage('approve-2', packet('approve'))
  const mismatch = replay([...claimed, admit(wrong)])
  assert.equal(mismatch.view.phase, 'pending_approval')
  assert.equal(mismatch.view.queued, decision.requestId)
  const admitted = replay([...claimed, admit(approve)])
  assert.equal(admitted.view.phase, 'approved_executing')
  assert.equal(admitted.view.title, 'Approved title')
  assert.equal(admitted.view.turn, 1)
  assert.equal(admitted.view.queued, null)
  assert.deepEqual(admitted.history, [decision])
  const ended = projection.apply(admitted, turnEnd('error'))
  assert.equal(ended.view.phase, 'execution_ended')
  assert.equal(ended.view.turn, 1)
})

test('implicit approval requires a pending plan and no queued explicit decision', () => {
  const decision = packet('approve', { implicit: true })
  const implicit = decisionMessage('implicit', decision)
  const accepted = replay([...pending, admit(implicit)])
  assert.equal(accepted.view.phase, 'approved_executing')
  assert.equal(accepted.view.queued, null)
  assert.deepEqual(accepted.history, [decision])
  const revise = decisionMessage('invalid', packet('revise', { implicit: true }))
  assert.equal(replay([...pending, mode(true), admit(revise)]).view.phase, 'drafting')
  assert.equal(replay([...pending, mode(true), admit(implicit)]).view.phase, 'drafting')
  const explicit = decisionMessage('explicit', packet('approve'))
  assert.equal(replay([...pending, insert(explicit), admit(implicit)]).view.phase, 'pending_approval')
})

test('re-entering planning withdraws or resumes the same unapproved plan', () => {
  const resumed = replay([...pending, mode(true)]).view
  assert.equal(resumed.phase, 'drafting')
  assert.deepEqual(resumed.previous, {})
  assert.equal(resumed.planId, planId)
  assert.equal(resumed.revision, rev(2))
  assert.equal(resumed.turn, null)
  const withdrawn = replay([...pending, mode(true), mode(false)]).view
  assert.equal(withdrawn.phase, 'withdrawn')
  assert.equal(withdrawn.planId, planId)
  assert.deepEqual(replay([...pending, mode(true), mode(false), mode(true)]).view, resumed)
})

test('a new cycle archives the pinned review without carrying feedback over to its draft', () => {
  const decision = packet('approve', { implicit: true })
  const approved = decisionMessage('a', decision)
  const next = replay([...pending, admit(approved), turnEnd(), mode(true)])
  assert.equal(next.view.phase, 'drafting')
  assert.equal(next.view.planId, null)
  assert.equal(next.view.revision, null)
  assert.deepEqual(next.history, [])
  assert.equal(next.view.previous[1].planId, planId)
  assert.equal(next.view.previous[1].phase, 'execution_ended')
  assert.equal(next.view.previous[1].title, 'Plan')
  assert.equal(next.view.previous[1].revision, rev(2))
  assert.deepEqual(next.previousReviews[planId].history, [decision])
})

test('malformed or spoofed decision notices are ignored', () => {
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
    assert.equal(replay([...pending, insert(message)]).view.queued, null)
    assert.equal(replay([...pending, insert(message), admit(message)]).view.phase, 'pending_approval')
  }
})
