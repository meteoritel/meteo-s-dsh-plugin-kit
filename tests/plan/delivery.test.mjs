import assert from 'node:assert/strict'
import test from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { createDraftStore, emptyDraft } from '../../components/plan/client/drafts.js'
import { selectReview, submitReview, reviewOf, reviewStatus, verifiedSource } from '../../components/plan/client/composer.js'
import { decodeAnswer, reviewQuestions } from '../../components/plan/protocol.js'

function fixture(factory = new IDBFactory()) {
  const session = { sessionId: 's', openState: 'open', removed: false, subagent: null }
  const snapshot = { state: 'open', channel: 'waterfall', closed: false }
  const calls = []
  const pending = {
    kind: 'question', sessionId: 's', dismissal: 'cancel', subscribe() {}, getSnapshot: () => snapshot,
    questions: reviewQuestions({ id: 'plan-review', detail: '# Plan\r\n',
      intent: { kind: 'plan-review', approve: 'Approve', callId: 'c' },
      options: [{ label: 'Approve' }, { label: 'Keep planning' }] }, 'r.' + crypto.randomUUID()),
    answer(payload) { assert.equal(this, pending); calls.push(payload) },
    dismiss() { assert.equal(this, pending); calls.push('cancel') },
  }
  const store = createDraftStore({ host: 'origin', principal: 'owner', workspace: 'cwd', sessionId: session.sessionId }, factory)
  const owner = { sessionId: 's', session, pendingInteraction: pending }
  const review = reviewOf(pending)
  const send = (action, draft = emptyDraft(review.ref)) => submitReview({ pending, review, store, action, draft,
    current: () => selectReview(owner) === pending })
  return { owner, snapshot, pending, calls, store, review, send }
}

test('only the live waterfall in the owning session takes the composer', () => {
  const { owner, pending, snapshot, review } = fixture()
  assert.equal(selectReview(owner), pending)
  assert.equal(review.ref.callId, 'c')
  assert.equal(review.source, '# Plan\n')
  for (const patch of [{ review: [] }, { callId: 'x' }, { sessionId: 'other' }, { dismissal: 'hide' },
    { kind: 'plan-review' }, { kind: 'approval' }, { answer: null }, { questions: [{}] }, { questions: [null, null] },
    { questions: [pending.questions[0], { ...pending.questions[1], id: 'wrong' }] }]) {
    assert.equal(selectReview({ ...owner, pendingInteraction: { ...pending, ...patch } }), null)
  }
  for (const change of [{ sessionId: 'other' }, { openState: 'cold' }, { removed: true }, { subagent: {} }]) {
    assert.equal(selectReview({ ...owner, session: { ...owner.session, ...change } }), null)
  }
  for (const change of [{ channel: 'rpc' }, { state: 'continued' }, { closed: true }]) {
    assert.equal(selectReview({ ...owner, pendingInteraction: { ...pending, getSnapshot: () => ({ ...snapshot, ...change }) } }), null)
  }
})

test('a shared lock sends exactly one answer; cancellation only dismisses', async () => {
  const { send, calls, review } = fixture()
  assert.deepEqual(await Promise.all([send('approve'), send('revise'), send('cancel')]), ['sent', 'busy', 'busy'])
  assert.equal(calls.length, 1)
  assert.equal(decodeAnswer(calls[0], review).outcome, 'approved')
  const cancel = fixture()
  await cancel.send('cancel')
  assert.deepEqual(cancel.calls, ['cancel'])
})

test('historical resources must match both the stable call and the source digest', () => {
  const { review } = fixture()
  const resource = { callId: 'c', markdown: '# Plan\r\n' }
  assert.equal(verifiedSource(review.ref, resource), review.source)
  assert.equal(verifiedSource(review.ref, { ...resource, callId: 'another' }), null)
  assert.equal(verifiedSource(review.ref, { ...resource, markdown: '# Changed' }), null)
  assert.equal(verifiedSource(review.ref, undefined), null)
})

test('only a live review says waiting; historical results never imply a current mode', () => {
  const t = key => key
  assert.equal(reviewStatus(t, undefined), 'unconfirmed · noDelivery')
  assert.equal(reviewStatus(t, undefined, true), 'waiting · noDelivery')
  assert.equal(reviewStatus(t, { outcome: 'approved', outerPending: true }), 'approved · outerPending · noDelivery')
  assert.equal(reviewStatus(t, { outcome: 'failed', queued: true }), 'failed · queued')
  assert.equal(reviewStatus(t, { outcome: 'revision', admitted: true, queued: true }), 'revision · admitted')
})

test('an unreadable draft partition permits an explicit revision but not approval', async () => {
  const { send, calls, review } = fixture({ open() { throw new Error('blocked') } })
  assert.equal(await send('approve'), 'conflict')
  assert.equal(await send('revise'), 'sent')
  assert.equal(calls.length, 1)
  assert.equal(decodeAnswer(calls[0], review).outcome, 'revision')
})

test('reset, replaced call or changed plan invalidates the pending clean check', async () => {
  for (const reason of ['reset', 'call', 'source']) {
    const { review, store, pending, calls } = fixture()
    let current = true
    const attempt = submitReview({ review, pending, store, action: 'approve', draft: emptyDraft(review.ref), current: () => current })
    if (reason === 'reset') current = false
    if (reason === 'call') pending.questions[0].intent.callId = 'changed'
    if (reason === 'source') pending.questions[0].detail = '# Other'
    assert.equal(await attempt, 'expired')
    assert.deepEqual(calls, [])
    store.close()
  }
})

test('stale session after clean check or freeze never answers, restores unsent draft', async () => {
  const first = fixture()
  const checking = first.send('approve')
  first.owner.session.removed = true
  assert.equal(await checking, 'expired')
  const { review, store, send, snapshot, calls } = fixture()
  const draft = await store.save({ ...emptyDraft(review.ref), instruction: 'change' })
  assert.equal(await send('approve'), 'conflict')
  const freezing = send('revise', draft)
  snapshot.closed = true
  assert.equal(await freezing, 'expired')
  assert.equal(store.snapshot()[0].frozen, undefined)
  assert.equal(store.snapshot()[0].instruction, 'change')
  assert.deepEqual([...first.calls, ...calls], [])
})

test('approval with feedback is sent directly; invalid feedback stays editable and uncertain delivery stays frozen', async () => {
  const { pending, review, store, send, calls } = fixture()
  const draft = await store.save({ ...emptyDraft(review.ref), instruction: 'revise' })
  assert.equal(await send('approve', draft), 'sent')
  assert.equal(decodeAnswer(calls.at(-1), review).outcome, 'approved')
  const invalid = fixture()
  const invalidDraft = await invalid.store.save({ ...emptyDraft(invalid.review.ref), instruction: 'revise' })
  assert.equal(await invalid.send('revise', { ...invalidDraft, instruction: 'x'.repeat(2001) }), 'invalid')
  let attempts = 0
  invalid.pending.answer = payload => {
    attempts++
    assert.deepEqual(decodeAnswer(payload, invalid.review).batch, invalid.store.snapshot()[0].frozen.batch)
    throw new Error('offline')
  }
  assert.equal(await invalid.send('revise', invalidDraft), 'unknown')
  assert.equal(await invalid.send('revise', invalidDraft), 'busy')
  assert.equal(attempts, 1)
  assert.ok(invalid.store.snapshot()[0].frozen)
  const redelivered = { ...invalid.pending }
  for (const action of ['revise', 'approve']) {
    for (const copy of [invalidDraft, invalid.store.snapshot()[0], emptyDraft(invalid.review.ref)]) {
      const result = await submitReview({ pending: redelivered, review: invalid.review, store: invalid.store, action, draft: copy, current: () => true })
      assert.equal(result, 'conflict')
    }
  }
  assert.equal(attempts, 1)
  store.close(); invalid.store.close()
})
