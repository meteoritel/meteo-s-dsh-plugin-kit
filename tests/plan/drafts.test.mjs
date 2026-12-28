import assert from 'node:assert/strict'
import test from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { createDraftStore, createDraftWriter, emptyDraft } from '../../components/plan/client/drafts.js'
import { planRef } from '../../components/plan/protocol.js'

const partition = { host: 'origin', principal: 'owner', workspace: 'work', sessionId: 'session' }
const ref = planRef('session', 'call', '# title')
const batch = { v: 1, ref, batchId: crypto.randomUUID(), requestId: 'r.' + crypto.randomUUID(),
  decision: 'revise', comments: [], instruction: 'edit' }

test('freeze survives reopen; only exact delivery and outcome clear unchanged edits', async () => {
  const factory = new IDBFactory()
  const first = createDraftStore(partition, factory)
  const saved = await first.save({ ...emptyDraft(ref), instruction: batch.instruction })
  const sent = await first.freeze(saved, batch)
  assert.equal(first.persistent, true)
  first.close()
  const store = createDraftStore(partition, factory)
  const row = { ...batch, outcome: 'revision', messageId: 'm', queued: true, admitted: true,
    feedbackDigest: sent.frozen.feedbackDigest, outerPending: false }
  for (const mismatch of [{ batchId: 'other' }, { requestId: 'other' }, { admitted: false }, { outcome: 'failed' },
    { outerPending: true }, { feedbackDigest: 'different' }, { queued: false }, { messageId: undefined }]) {
    await store.reconcile([{ ...row, ...mismatch }])
    assert.deepEqual(store.snapshot(), [sent])
  }
  await store.save({ ...sent, instruction: 'new' })
  await store.reconcile([row])
  assert.equal(store.snapshot()[0].instruction, 'new')
  assert.equal(store.snapshot()[0].frozen, undefined)
  await store.remove(store.snapshot()[0])
  const clean = await store.save({ ...emptyDraft(ref), instruction: batch.instruction })
  await store.freeze(clean, batch)
  await store.reconcile([row])
  assert.deepEqual(store.snapshot(), [])
  store.close()
})

test('partition, concurrent edit and page-only isolation', async () => {
  const factory = new IDBFactory()
  const a = createDraftStore(partition, factory)
  const b = createDraftStore(partition, factory)
  const base = await a.save({ ...emptyDraft(ref), instruction: 'a' })
  await b.save({ ...base, instruction: 'b' })
  const copy = await a.save({ ...base, instruction: 'c' })
  assert.deepEqual(a.snapshot().map(item => item.instruction), ['b', 'c'])
  await assert.rejects(a.freeze(copy, batch))
  await assert.rejects(a.remove(base))
  assert.equal(await b.checkClean(ref), false)
  for (const field of Object.keys(partition)) {
    const other = createDraftStore({ ...partition, [field]: 'other' }, factory)
    await other.reconcile([])
    assert.deepEqual(other.snapshot(), [])
    other.close()
  }
  const page = createDraftStore({ ...partition, principal: undefined }, factory)
  await page.reconcile([])
  assert.equal(page.persistent, false)
  assert.deepEqual(page.snapshot(), [])
  assert.equal(await page.checkClean(ref), false)
  assert.equal(await page.checkClean(ref, 'revise'), true)
  await page.save({ ...emptyDraft(ref), instruction: 'private' })
  assert.equal(await page.checkClean(ref, 'revise'), false)
  const failed = createDraftStore(partition, { open() { throw new Error('disabled') } })
  assert.equal(await failed.checkClean(ref), false)
  assert.equal(failed.failed, true)
  a.close(); b.close(); page.close(); failed.close()
})

test('approved execution batch clears only after its message is admitted', async () => {
  const store = createDraftStore(partition, new IDBFactory())
  const batch = { v: 1, ref, batchId: crypto.randomUUID(), requestId: 'r.' + crypto.randomUUID(),
    decision: 'approve', comments: [], instruction: 'edit in place' }
  const saved = await store.save({ ...emptyDraft(ref), instruction: batch.instruction })
  const sent = await store.freeze(saved, batch)
  const row = { ...batch, outcome: 'approved', messageId: 'm', queued: true, admitted: true,
    feedbackDigest: sent.frozen.feedbackDigest, outerPending: false }
  await store.reconcile([{ ...row, decision: 'revise' }])
  assert.equal(store.snapshot()[0].frozen.batch.batchId, batch.batchId)
  await store.reconcile([row])
  assert.deepEqual(store.snapshot(), [])
  store.close()
})

test('a failed freeze refreshes the competing version without overwriting it or losing persistence', async () => {
  const factory = new IDBFactory()
  const first = createDraftStore(partition, factory)
  const other = createDraftStore(partition, factory)
  const original = await first.save({ ...emptyDraft(ref), instruction: 'edit' })
  const replacement = await other.save({ ...original, instruction: 'changed' })
  await assert.rejects(first.freeze(original, batch))
  assert.equal(first.persistent, true)
  assert.deepEqual(first.snapshot(), [replacement])
  await first.save({ ...original, instruction: '' })
  assert.deepEqual(first.snapshot(), [replacement])
  first.close(); other.close()
})

test('clearing the last edit removes an empty draft and preserves subsequent typing', async () => {
  const store = createDraftStore(partition, new IDBFactory())
  const write = createDraftWriter(store, emptyDraft(ref))
  await write({ comments: [], instruction: 'text' })
  await write({ comments: [], instruction: '  ' })
  assert.deepEqual(store.snapshot(), [])
  assert.equal(await store.checkClean(ref), true)
  await write({ comments: [], instruction: 'more' })
  assert.deepEqual(store.snapshot().map(d => d.instruction), ['more'])
  store.close()
})

test('queued typing follows the version and id returned after a concurrent write', async () => {
  const factory = new IDBFactory()
  const a = createDraftStore(partition, factory)
  const b = createDraftStore(partition, factory)
  const base = await a.save({ ...emptyDraft(ref), instruction: 'a' })
  await b.save({ ...base, instruction: 'other' })
  const write = createDraftWriter(a, base)
  await Promise.all(['b', 'bc', 'bcd'].map(instruction => write({ comments: [], instruction })))
  assert.deepEqual(a.snapshot().map(d => d.instruction), ['other', 'bcd'])
  a.close(); b.close()
})

test('a denied IndexedDB getter leaves edits in memory and never certifies a clean draft', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, get() { throw new Error('Denied') } })
  try {
    const store = createDraftStore(partition)
    assert.equal(await store.checkClean(ref), false)
    await store.save({ ...emptyDraft(ref), instruction: 'keep' })
    assert.equal(store.snapshot()[0].instruction, 'keep')
    assert.equal(store.failed, true)
    store.close()
  } finally {
    if (original) Object.defineProperty(globalThis, 'indexedDB', original)
    else delete globalThis.indexedDB
  }
})
