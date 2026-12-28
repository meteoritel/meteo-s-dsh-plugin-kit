import assert from 'node:assert/strict'
import test from 'node:test'
import { projection } from '../../components/plan/projection.js'
import { digest, FEEDBACK_SOURCE_KIND, feedbackSummary, feedbackText, planRef, RECEIPT_PREFIX } from '../../components/plan/protocol.js'

const plan = '# Private details\r\n'
const ref = planRef('s', 'c', plan)
const requestId = 'r.' + crypto.randomUUID()
const batchId = crypto.randomUUID()
const messageId = 'm'
const batch = { batchId, requestId, ref, decision: 'revise', comments: [], instruction: 'private opinion' }
const text = feedbackText(batch)
const feedbackMessage = (id, value) => ({ id, role: 'user',
  source: { kind: FEEDBACK_SOURCE_KIND, form: 'notice', summary: feedbackSummary(value) },
  content: [{ type: 'text', text: feedbackText(value) }] })
const message = feedbackMessage(messageId, batch)
const revision = { ref, requestId, batchId, messageId, feedbackDigest: digest(text), outcome: 'revision' }
const approval = { ref, requestId, outcome: 'approved' }
const start = { type: 'turn/start', data: { turn: 1 } }
const call = { type: 'tool/call', data: { name: 'exit_plan_mode', arguments: JSON.stringify({ plan }), turn: 1, callId: 'c' } }
const queued = { type: 'agent/inbox/spliced', data: { target: 'next-step', inserted: [message] } }
const admitted = { type: 'user/message', data: message }
const block = receipt => ({ type: 'text', text: RECEIPT_PREFIX + JSON.stringify(receipt) })
const error = { code: 'PLAN_REVISION_REQUESTED' }

function result(receipt, { id = 'c', isError = false, content = [block(receipt)], sourceId = id } = {}) {
  return { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: sourceId }, toolCallId: id,
    content, isError }, ...isError && { error } } }
}

function replay(...events) {
  const init = projection.init({ id: 's', agentPreset: 'standard' })
  const state = [start, ...events].reduce((prev, event, index) => projection.apply(prev, { ...event, seq: index + 1 }), init)
  projection.stateSchema.parse(JSON.parse(JSON.stringify(state)))
  const view = projection.wire.viewSchema.parse(projection.wire.view(state))
  assert.doesNotMatch(JSON.stringify(view), /Private details|private opinion|rawDigest|batches/)
  return view.reviews[0]
}

test('native revision requires its own receipt, queue and exact admission in order', () => {
  const revise = result(revision, { isError: true })
  assert.equal(replay(call, queued, queued, revise, admitted).admitted, true)
  assert.equal(replay(call, queued, revise, admitted).outcome, 'revision')
  assert.equal(replay(call, queued, revise).admitted, false)
  assert.equal(replay(call, queued, admitted, revise).outcome, 'unconfirmed')
  assert.equal(replay(call, queued, revise, { ...admitted, data: { ...message, id: 'other' } }).admitted, false)
  assert.equal(replay(call, queued, revise, { ...admitted, data: { ...message, content: [{ type: 'text', text: text + ' ' }] } }).admitted, false)
  for (const events of [[call, revise, admitted], [call, queued, result(revision), admitted],
    [call, queued, result({ ...revision, batchId: crypto.randomUUID() }, { isError: true }), admitted],
    [call, queued, revise, revise, admitted], [call, queued, result(approval)],
    [call, { ...queued, data: { ...queued.data, inserted: [{ ...message, source: { kind: 'user' } }] } }, revise, admitted]]) {
    assert.notEqual(replay(...events).outcome, 'revision')
  }
})

test('orphan, duplicate, wrong version, error and contradictory receipts never approve', () => {
  const approved = result(approval)
  assert.equal(replay(approved), undefined)
  assert.equal(replay(call, approved).outcome, 'approved')
  assert.equal(replay(call, result({ ...approval, outcome: 'dismissed' })).outcome, 'dismissed')
  for (const events of [[call, approved, approved], [call, call, approved], [call, result(approval, { sourceId: 'x' })],
    [call, result(approval, { isError: true })], [call, result(approval, { content: [block(approval), block(approval)] })],
    [call, result({ ...approval, ref: planRef('s', 'c', '# Changed') })], [call, result({ ...approval, batchId })],
    [call, result(approval, { content: [{ type: 'text', text: 'Plan approved' }] })]]) {
    assert.notEqual(replay(...events).outcome, 'approved')
  }
})

test('approved execution notes require the matching queued message and successful approval receipt', () => {
  const approvedBatch = { batchId: crypto.randomUUID(), requestId, ref, decision: 'approve', comments: [], instruction: 'private execution note' }
  const approvedText = feedbackText(approvedBatch)
  const approvedMessage = feedbackMessage('approved-message', approvedBatch)
  assert.equal(approvedMessage.content[0].text, approvedText)
  const approved = { ref, requestId, outcome: 'approved', decision: 'approve', batchId: approvedBatch.batchId,
    messageId: approvedMessage.id, feedbackDigest: digest(approvedText) }
  const approvedQueued = { type: 'agent/inbox/spliced', data: { target: 'next-step', inserted: [approvedMessage] } }
  const approvedAdmitted = { type: 'user/message', data: approvedMessage }
  assert.equal(replay(call, approvedQueued, result(approved), approvedAdmitted).outcome, 'approved')
  assert.equal(replay(call, result(approved)).outcome, 'unconfirmed')
  assert.notEqual(replay(call, approvedQueued, result({ ...approved, decision: 'revise' }), approvedAdmitted).outcome, 'approved')
  assert.notEqual(replay(call, approvedQueued, result(approved, { isError: true }), approvedAdmitted).outcome, 'approved')
})

test('PTC joins the exact dispatched child with its outer program and preserves failure', () => {
  const data = { name: 'exit_plan_mode', subCallId: 'c', rootCallId: 'parent', parentCallId: 'parent', arguments: { plan } }
  const begin = { type: 'tool/ptc-dispatch-start', data }
  const child = { type: 'tool/ptc-dispatch', data: { ...data, isError: true, error, content: [block(revision)] } }
  const outer = result(null, { id: 'parent', content: [] })
  assert.equal(replay(begin, queued, child).outerPending, true)
  const row = replay(begin, queued, child, outer, admitted)
  assert.equal(row.outcome, 'revision')
  assert.equal(row.outerPending, false)
  assert.equal(row.admitted, true)
  assert.equal(replay(begin, queued, child, result(null, { id: 'parent', isError: true }), admitted).outcome, 'failed')
  assert.equal(replay(begin, queued, child, outer, outer, admitted).outcome, 'unconfirmed')
  for (const change of [{ arguments: { plan: '# Other' } }, { parentCallId: 'x' }, { rootCallId: 'x' }]) {
    assert.equal(replay(begin, queued, { ...child, data: { ...child.data, ...change } }, outer).outcome, 'unconfirmed')
  }
})

test('unrelated events and internal command epochs do not publish new views', () => {
  const state = projection.init({ id: 's' })
  assert.equal(state.entered, false)
  assert.equal(projection.wire.summary, false)
  assert.equal(projection.apply(state, { type: 'step/start' }), state)
  for (const event of [start, { type: 'plan/mode', data: { active: false } },
    { type: 'command/run', data: { name: 'plan' } }]) {
    assert.equal(projection.apply(state, { ...event, seq: 1 }).view, state.view)
  }
  const entered = projection.apply(state, { type: 'plan/mode', data: { active: true }, seq: 2 })
  assert.equal(entered.entered, true)
  const exited = projection.apply(entered, { type: 'plan/mode', data: { active: false }, seq: 3 })
  assert.equal(exited.entered, true)
  assert.deepEqual(Object.keys(projection.wire.view(exited)).sort(), ['active', 'reviews'])
})

test('mismatched directive in v2 feedback notice is rejected during replay', () => {
  const invalidPacket = JSON.stringify({ ...JSON.parse(text), directive: 'stale directive' })
  const badQueue = { type: 'agent/inbox/spliced', data: { target: 'next-step',
    inserted: [{ ...message, content: [{ type: 'text', text: invalidPacket }] }] } }
  assert.equal(replay(call, badQueue).queued, false)
})
