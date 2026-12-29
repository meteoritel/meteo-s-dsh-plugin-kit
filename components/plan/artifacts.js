import { createHash, randomUUID } from 'node:crypto'
import { link, lstat, mkdir, open, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { dshPath } from '@deepseek-ai/dsh-home-paths'
import { normalizePlan } from './protocol.js'

export const MAX_PLAN_BYTES = 256 * 1024
const locks = new Map()

export class PlanError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

// The first write has no plan ID yet, so creation and all later actions share the session lock.
export async function withPlanLock(sessionId, work) {
  const previous = locks.get(sessionId)
  const gate = Promise.withResolvers()
  locks.set(sessionId, gate.promise)
  await previous
  try {
    return await work()
  } finally {
    gate.resolve()
    if (locks.get(sessionId) === gate.promise) locks.delete(sessionId)
  }
}

function paths(sessionId, planId, dir) {
  return { sessionId, planId, dir, path: path.join(dir, 'plan.md'),
    meta: path.join(dir, 'plan.meta.json'), comments: path.join(dir, 'plan.comments.json') }
}

export function planFiles(sessionId, planId) {
  if (!/^[\w-]+$/.test(sessionId) || !/^[a-f0-9-]{36}$/.test(planId)) {
    throw new PlanError('identity', 'Invalid plan identity')
  }
  const dir = dshPath('data', 'dsh-meteo-plugin-kit', 'plans', sessionId, planId)
  return paths(sessionId, planId, dir)
}

export async function readText(filename, limit) {
  if (!(await lstat(filename)).isFile()) throw new PlanError('invalid', 'Expected a regular file')
  const file = await open(filename, 'r')
  try {
    const bytes = Buffer.allocUnsafe(limit + 1)
    let size = 0
    while (size <= limit) {
      const { bytesRead } = await file.read(bytes, size, bytes.length - size)
      if (!bytesRead) break
      size += bytesRead
    }
    if (size > limit) throw new PlanError('size', 'File exceeds the size limit')
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, size))
    } catch {
      throw new PlanError('encoding', 'File is not valid UTF-8')
    }
  } finally {
    await file.close()
  }
}

export async function atomicWrite(filename, content, beforeCommit) {
  const temp = `${filename}.${randomUUID()}.tmp`
  const file = await open(temp, 'wx', 0o600)
  try {
    try {
      await file.writeFile(content)
      await file.sync()
    } finally {
      await file.close()
    }
    if (beforeCommit) await beforeCommit()
    await rename(temp, filename)
  } finally {
    await rm(temp, { force: true })
  }
}

function planTitle(content) {
  return /^#[ \t]+(\S[^\n]*)/.exec(content.trim())?.[1].trim().slice(0, 240) ?? null
}

function document(raw) {
  const content = normalizePlan(raw)
  if (!content.isWellFormed() || content.includes('\0')) throw new PlanError('encoding', 'Invalid UTF-8 plan')
  if (Buffer.byteLength(content) > MAX_PLAN_BYTES) throw new PlanError('size', 'Plan exceeds 256 KiB')
  const title = planTitle(content) ?? 'plan.md'
  return { content, title, revision: createHash('sha256').update(content).digest('hex') }
}

export function requirePlan(doc) {
  if (planTitle(doc.content) === null) {
    throw new PlanError('invalid', 'Start line 1 of the plan with a non-empty # <Title> heading (no leading frontmatter)')
  }
}

export function isValidPlan(doc) {
  return planTitle(doc.content) !== null
}

export function checkRevision(doc, expected) {
  if (doc.revision !== expected) {
    throw new PlanError('stale', `Plan changed. Call plan_file_read to inspect revision ${doc.revision} before retrying.`)
  }
}

async function cacheMetadata(files, doc, lastUpdatedBy) {
  let previous
  try {
    previous = JSON.parse(await readText(files.meta, 4096))
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError) && error.code !== 'size') throw error
  }
  if (previous?.schemaVersion === 1 && previous.sessionId === files.sessionId && previous.planId === files.planId &&
      previous.revision === doc.revision && previous.title === doc.title) return
  const now = new Date().toISOString()
  const meta = { schemaVersion: 1, planId: files.planId, sessionId: files.sessionId,
    createdAt: previous?.createdAt ?? now, updatedAt: now, title: doc.title, revision: doc.revision, lastUpdatedBy }
  await atomicWrite(files.meta, JSON.stringify(meta))
}

async function readBody(files) {
  return document(await readText(files.path, MAX_PLAN_BYTES * 2))
}

export async function readPlan(files) {
  const doc = await readBody(files)
  try {
    await cacheMetadata(files, doc, 'external')
  } catch (error) {
    doc.metadataError = error.message
  }
  return doc
}

export async function createPlan(files, raw, initialize) {
  const doc = document(raw)
  const dir = `${files.dir}.${randomUUID()}.tmp`
  const staging = paths(files.sessionId, files.planId, dir)
  await mkdir(dir, { recursive: true })
  try {
    await atomicWrite(staging.path, doc.content)
    await cacheMetadata(staging, doc, 'model')
    await initialize(staging, doc.revision)
    await rename(dir, files.dir)
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
  return doc
}

export async function copyInheritedPlan(session, state) {
  const { owner, view, queue } = state
  if (!owner || owner === session.id || !session.inheritedEventCount || !view.planId) return
  const files = planFiles(session.id, view.planId)
  try {
    await lstat(files.dir)
    return
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const source = planFiles(owner, view.planId)
  await withPlanLock(owner, async () => {
    const doc = await readBody(source)
    await createPlan(files, doc.content, async staging => {
      await atomicWrite(staging.comments, await readText(source.comments, 48 * 1024))
      let revision = queue?.decision === 'approve' ? queue.revision : null
      if (view.phase === 'approved_executing' || view.phase === 'execution_ended') revision = view.revision
      if (revision) await pinPlan(staging, await readPin(source, revision))
    })
  })
}

export async function writePlan(files, raw, expectedRevision) {
  const doc = document(raw)
  await atomicWrite(files.path, doc.content, async () => {
    checkRevision(await readBody(files), expectedRevision)
  })
  // A failed cache write must not mask a committed change to the body.
  try {
    await cacheMetadata(files, doc, 'model')
  } catch (error) {
    doc.metadataError = error.message
  }
  return doc
}

export function applyEdits(content, edits) {
  const spans = edits.map(({ oldText, newText }) => {
    const search = normalizePlan(oldText)
    const start = content.indexOf(search)
    if (!search || start < 0 || content.indexOf(search, start + 1) !== -1) {
      throw new PlanError('match', 'Each oldText must occur exactly once in the base revision')
    }
    return { start, end: start + search.length, replacement: normalizePlan(newText) }
  })
  spans.sort((left, right) => left.start - right.start)
  let cursor = 0
  let updated = ''
  for (const span of spans) {
    if (span.start < cursor) throw new PlanError('overlap', 'Edit ranges overlap')
    updated += content.slice(cursor, span.start) + span.replacement
    cursor = span.end
  }
  return updated + content.slice(cursor)
}

function pinPath(files, revision) {
  if (!/^[a-f0-9]{64}$/.test(revision)) throw new PlanError('identity', 'Invalid revision')
  return path.join(files.dir, 'pins', `${revision}.md`)
}

export async function readPin(files, revision) {
  const doc = document(await readText(pinPath(files, revision), MAX_PLAN_BYTES))
  if (doc.revision !== revision) throw new PlanError('pin', 'Approved snapshot is corrupt')
  return doc
}

export async function pinPlan(files, doc) {
  const filename = pinPath(files, doc.revision)
  await mkdir(path.dirname(filename), { recursive: true })
  const temp = `${filename}.${randomUUID()}.tmp`
  try {
    await atomicWrite(temp, doc.content)
    // Linking publishes the complete snapshot without replacing an existing approval.
    await link(temp, filename)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    await readPin(files, doc.revision)
  } finally {
    await rm(temp, { force: true })
  }
}
