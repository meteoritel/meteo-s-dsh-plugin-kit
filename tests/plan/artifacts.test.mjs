import assert from 'node:assert/strict'
import test, { after, before } from 'node:test'
import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  MAX_PLAN_BYTES, PlanError, applyEdits, atomicWrite, copyInheritedPlan, createPlan, pinPlan,
  planFiles, readPin, readPlan, requirePlan, withPlanLock, writePlan,
} from '../../components/plan/artifacts.js'
import { initializeComments, readComments, saveComments } from '../../components/plan/comments.js'
import { anchorAt } from '../../components/plan/protocol.js'

const tempRoot = path.resolve('.local/temp')
let home
let previousHome
let sessionCounter = 0

before(async () => {
  await mkdir(tempRoot, { recursive: true })
  home = await mkdtemp(path.join(tempRoot, 'plan-artifacts-'))
  previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
})

after(async () => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  if (path.dirname(home) === tempRoot) await rm(home, { recursive: true, force: true })
})

const sessionId = () => `sessions-${++sessionCounter}-${crypto.randomUUID()}`
const code = expected => error => error instanceof PlanError && error.code === expected
const errno = expected => error => error.code === expected

async function makePlan(raw = '# Plan\nalpha beta\n') {
  const files = planFiles(sessionId(), crypto.randomUUID())
  const doc = await createPlan(files, raw, initializeComments)
  return { files, doc }
}

function commentFor(content, quote, body = 'note') {
  const start = content.indexOf(quote)
  assert.ok(start >= 0, `missing quote ${quote}`)
  const now = new Date().toISOString()
  return { id: crypto.randomUUID(), ...anchorAt(content, start, start + quote.length), body, status: 'open', createdAt: now, updatedAt: now }
}

function deferred() {
  let resolve
  const promise = new Promise(res => { resolve = res })
  return { promise, resolve }
}

async function tick() {
  for (let i = 0; i < 3; i++) await Promise.resolve()
  await new Promise(resolve => setImmediate(resolve))
}

test('identity, line endings, digest, heading validation, encoding and size share one model', async () => {
  assert.throws(() => planFiles('bad/id', crypto.randomUUID()), code('identity'))
  assert.throws(() => planFiles('good', 'not-a-plan-id'), code('identity'))

  const { files, doc } = await makePlan('# Title\r\nAlpha\r\n')
  assert.equal(doc.content, '# Title\nAlpha\n')
  assert.equal(doc.title, 'Title')
  assert.equal(doc.revision, createHash('sha256').update(doc.content).digest('hex'))
  assert.equal(await readFile(files.path, 'utf8'), doc.content)
  const meta = JSON.parse(await readFile(files.meta, 'utf8'))
  assert.equal(meta.schemaVersion, 1)
  assert.equal(meta.planId, files.planId)
  assert.equal(meta.sessionId, files.sessionId)
  assert.equal(meta.revision, doc.revision)
  assert.equal(meta.title, 'Title')
  assert.equal(meta.lastUpdatedBy, 'model')
  const comments = JSON.parse(await readFile(files.comments, 'utf8'))
  assert.equal(comments.schemaVersion, 1)
  assert.equal(comments.planId, files.planId)
  assert.equal(comments.version, 0)
  assert.equal(comments.planRevision, doc.revision)

  const spaced = await makePlan('  # Spaced Title  \nbody')
  assert.equal(spaced.doc.title, 'Spaced Title')
  requirePlan(spaced.doc)
  for (const raw of ['draft without heading', '#   \nbody', '## Sub heading', '#\t']) {
    const draft = await makePlan(raw)
    assert.equal(draft.doc.title, 'plan.md')
    assert.throws(() => requirePlan(draft.doc), code('invalid'))
  }

  await writeFile(files.path, Buffer.from([0xff, 0xfe, 0xfd]))
  await assert.rejects(readPlan(files), code('encoding'))
  await writeFile(files.path, `# Big\n${'x'.repeat(MAX_PLAN_BYTES)}`)
  await assert.rejects(readPlan(files), code('size'))
})

test('incremental edits replace across lines, preserve untouched text and reject ambiguity, overlap or empty matches', async () => {
  assert.equal(applyEdits('# T\nalpha beta\nomega\n', [
    { oldText: 'omega', newText: 'last' },
    { oldText: 'alpha beta', newText: 'gamma\r\ndelta' },
  ]), '# T\ngamma\ndelta\nlast\n')
  assert.equal(applyEdits('# T\nkeep\n', [{ oldText: 'keep', newText: '' }]), '# T\n\n')
  assert.equal(applyEdits('🌷 one', [{ oldText: '🌷', newText: '🐱' }]), '🐱 one')
  assert.equal(applyEdits('a\nb', [{ oldText: 'a\r\nb', newText: 'c\rd' }]), 'c\nd')
  assert.throws(() => applyEdits('a a', [{ oldText: 'a', newText: 'b' }]), code('match'))
  assert.throws(() => applyEdits('abc', [{ oldText: 'missing', newText: 'x' }]), code('match'))
  assert.throws(() => applyEdits('abc', [{ oldText: '', newText: 'x' }]), code('match'))
  assert.throws(() => applyEdits('alpha beta gamma', [
    { oldText: 'alpha beta', newText: 'x' },
    { oldText: 'beta gamma', newText: 'y' },
  ]), code('overlap'))
})

test('stale writes and failed atomic commits leave the original body intact and no temporary file behind', async () => {
  const { files, doc } = await makePlan('# T\nbase\n')
  assert.equal((await writePlan(files, '# T\nv1\n', doc.revision)).content, '# T\nv1\n')
  const original = await readFile(files.path, 'utf8')
  await writeFile(files.path, '# T\nexternal\n')
  await assert.rejects(writePlan(files, '# T\noverwrite\n', doc.revision), code('stale'))
  assert.equal(await readFile(files.path, 'utf8'), '# T\nexternal\n')
  await assert.rejects(atomicWrite(files.path, 'destroyed', async () => { throw new Error('injected') }), /injected/)
  assert.equal(await readFile(files.path, 'utf8'), '# T\nexternal\n')
  assert.equal((await readdir(files.dir)).some(name => name.endsWith('.tmp')), false)
  await writeFile(files.path, original)
})

test('metadata is a repair cache: corrupt or unwritable cache never blocks reading or writing the body', async () => {
  const { files, doc } = await makePlan('# Title\nbody\n')
  await writeFile(files.meta, '{broken')
  const repaired = await readPlan(files)
  assert.equal(repaired.revision, doc.revision)
  const meta = JSON.parse(await readFile(files.meta, 'utf8'))
  assert.equal(meta.revision, doc.revision)
  assert.equal(meta.title, 'Title')
  assert.equal(meta.lastUpdatedBy, 'external')

  await rm(files.meta)
  await mkdir(files.meta)
  const written = await writePlan(files, '# Title\nupdated\n', doc.revision)
  assert.ok(written.metadataError)
  assert.equal(await readFile(files.path, 'utf8'), '# Title\nupdated\n')
  const read = await readPlan(files)
  assert.equal(read.revision, written.revision)
  assert.ok(read.metadataError)
  const saved = await saveComments(files, read, await readComments(files, read, -1), { comments: [], instruction: 'still works' })
  assert.equal(saved.instruction, 'still works')
  assert.equal(JSON.parse(await readFile(files.comments, 'utf8')).instruction, 'still works')

  await rm(files.meta, { recursive: true })
  const fixed = await readPlan(files)
  assert.equal(fixed.metadataError, undefined)
  const restored = JSON.parse(await readFile(files.meta, 'utf8'))
  assert.equal(restored.revision, written.revision)
  assert.equal(restored.title, 'Title')
})

test('missing or corrupt comment sidecars and approval pins are explicit errors', async () => {
  const { files, doc } = await makePlan('# Plan\nalpha beta\n')
  await rm(files.comments)
  await assert.rejects(readComments(files, doc, -1), errno('ENOENT'))
  await writeFile(files.comments, '{broken')
  await assert.rejects(readComments(files, doc, -1), code('commentsError'))
  await initializeComments(files, doc.revision)
  const mismatched = JSON.parse(await readFile(files.comments, 'utf8'))
  mismatched.planId = crypto.randomUUID()
  await writeFile(files.comments, JSON.stringify(mismatched))
  await assert.rejects(readComments(files, doc, -1), code('commentsError'))
  await initializeComments(files, doc.revision)

  await pinPlan(files, doc)
  const pin = path.join(files.dir, 'pins', `${doc.revision}.md`)
  assert.equal((await readPin(files, doc.revision)).content, doc.content)
  await writeFile(pin, '# Corrupt\n')
  await assert.rejects(readPin(files, doc.revision), code('pin'))
  await rm(pin)
  await assert.rejects(readPin(files, doc.revision), errno('ENOENT'))
})

test('comments use version CAS results, relocate on external edits, mark orphans and archive submitted batches', async () => {
  const { files, doc } = await makePlan('# T\nalpha beta\n')
  const initial = await readComments(files, doc, -1)
  assert.equal(initial.version, 0)
  const first = commentFor(doc.content, 'beta', 'note')
  const saved = await saveComments(files, doc, initial, { comments: [first], instruction: 'first' })
  assert.equal(saved.version, 1)
  assert.equal(saved.planRevision, doc.revision)

  const movedDoc = await writePlan(files, '# T\nshifted alpha beta\n', doc.revision)
  const relocated = await readComments(files, movedDoc, -1)
  assert.equal(relocated.comments[0].status, 'open')
  assert.equal(relocated.comments[0].range.start, movedDoc.content.indexOf('beta'))
  await assert.rejects(saveComments(files, movedDoc, relocated, { comments: [first], instruction: 'bad' }), code('anchor'))
  const accepted = await saveComments(files, movedDoc, relocated, { comments: relocated.comments, instruction: 'second' })
  assert.equal(accepted.version, 2)
  const archived = await readComments(files, movedDoc, accepted.version)
  assert.equal(archived.version, 3)
  assert.deepEqual(archived.comments, [])
  assert.equal(archived.instruction, '')

  const orphanDoc = await writePlan(files, '# T\nall changed\n', movedDoc.revision)
  const moved = await readComments(files, orphanDoc, accepted.version - 1)
  assert.equal(moved.comments[0].status, 'orphan')
  const kept = await saveComments(files, orphanDoc, moved, { comments: moved.comments, instruction: 'keep orphan' })
  assert.equal(kept.comments[0].status, 'orphan')
  assert.equal(kept.comments[0].quote, 'beta')
  assert.equal(kept.comments[0].body, 'note')
})

test('session locks serialize work, guard the first write and release after failures', async () => {
  const lockId = `lock-${crypto.randomUUID()}`
  const gate = deferred()
  const order = []
  let running = 0
  let peak = 0
  const first = withPlanLock(lockId, async () => {
    running++
    peak = Math.max(peak, running)
    order.push('first')
    await gate.promise
    running--
    return 'first'
  })
  const second = withPlanLock(lockId, async () => {
    running++
    peak = Math.max(peak, running)
    order.push('second')
    await tick()
    running--
    return 'second'
  })
  await tick()
  assert.deepEqual(order, ['first'])
  assert.equal(peak, 1)
  gate.resolve()
  assert.deepEqual(await Promise.all([first, second]), ['first', 'second'])
  assert.equal(peak, 1)
  await assert.rejects(withPlanLock(lockId, async () => { throw new Error('boom') }), /boom/)
  assert.equal(await withPlanLock(lockId, async () => 42), 42)

  const { files, doc } = await makePlan('# T\n0\n')
  await Promise.all([1, 2, 3].map(async value => withPlanLock(files.sessionId, async () => {
    const base = await readPlan(files)
    await writePlan(files, `${base.content}${value}`, base.revision)
  })))
  const final = await readPlan(files)
  assert.equal(final.content, '# T\n0\n123')
  assert.notEqual(final.revision, doc.revision)
})

test('failed creation cleans its staging directory', async () => {
  const files = planFiles(sessionId(), crypto.randomUUID())
  await assert.rejects(createPlan(files, '# Fail\n', async () => { throw new Error('init failed') }), /init failed/)
  await assert.rejects(lstat(files.dir), errno('ENOENT'))
  assert.deepEqual(await readdir(path.dirname(files.dir)), [])
})

test('fork copies the plan, comments and approved pin into an isolated writable directory and retries idempotently', async () => {
  const { files, doc } = await makePlan('# Approved\nalpha\n')
  const feedback = await readComments(files, doc, -1)
  const item = commentFor(doc.content, 'alpha', 'keep')
  await saveComments(files, doc, feedback, { comments: [item], instruction: 'keep' })
  await pinPlan(files, doc)

  const child = { id: sessionId(), inheritedEventCount: 5 }
  const state = { owner: files.sessionId, view: { planId: files.planId, phase: 'approved_executing', revision: doc.revision }, queue: null }
  await copyInheritedPlan(child, state)
  const childFiles = planFiles(child.id, files.planId)
  assert.notEqual(childFiles.dir, files.dir)
  assert.equal((await readPlan(childFiles)).content, doc.content)
  assert.equal((await readPin(childFiles, doc.revision)).content, doc.content)
  assert.equal(await readFile(childFiles.comments, 'utf8'), await readFile(files.comments, 'utf8'))

  await writePlan(childFiles, '# Child\nchanged\n', doc.revision)
  const childDoc = await readPlan(childFiles)
  const childFeedback = await readComments(childFiles, childDoc, -1)
  await saveComments(childFiles, childDoc, childFeedback, { comments: childFeedback.comments, instruction: 'child only' })
  assert.equal((await readPlan(files)).content, doc.content)
  assert.equal(JSON.parse(await readFile(files.comments, 'utf8')).instruction, 'keep')

  await copyInheritedPlan(child, state)
  assert.equal((await readPlan(childFiles)).content, '# Child\nchanged\n')
  assert.equal((await readPin(childFiles, doc.revision)).content, doc.content)

  const missingPlan = crypto.randomUUID()
  const missingChild = { id: sessionId(), inheritedEventCount: 2 }
  await assert.rejects(copyInheritedPlan(missingChild, {
    owner: files.sessionId, view: { planId: missingPlan, phase: 'pending_approval', revision: null }, queue: null,
  }), errno('ENOENT'))
  await assert.rejects(lstat(planFiles(missingChild.id, missingPlan).dir), errno('ENOENT'))
  await copyInheritedPlan({ id: sessionId(), inheritedEventCount: 1 },
    { owner: files.sessionId, view: { planId: null, phase: 'withdrawn', revision: null }, queue: null })
})
