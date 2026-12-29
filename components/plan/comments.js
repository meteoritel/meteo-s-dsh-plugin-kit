import { z } from 'zod'
import { atomicWrite, checkRevision, PlanError, readPlan, readText } from './artifacts.js'
import { anchorAt, PLAN_LIMITS, relocate } from './protocol.js'

export const revisionSchema = z.string().regex(/^[0-9a-f]{64}$/)
const position = z.int().positive()
const range = z.strictObject({
  start: z.int().nonnegative(),
  end: position,
  startLine: position,
  startColumn: position,
  endLine: position,
  endColumn: position,
})
const comment = z.strictObject({
  id: z.uuidv4(),
  range,
  quote: z.string().min(1),
  prefix: z.string().max(PLAN_LIMITS.contextWindow),
  suffix: z.string().max(PLAN_LIMITS.contextWindow),
  body: z.string().max(PLAN_LIMITS.maxTextLength).refine(text => Boolean(text.trim())),
  status: z.enum(['open', 'orphan']),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export const feedbackSchema = z.strictObject({
  comments: z.array(comment).max(PLAN_LIMITS.maxComments),
  instruction: z.string().max(PLAN_LIMITS.maxTextLength),
})
const sidecar = feedbackSchema.extend({
  schemaVersion: z.literal(1),
  planId: z.uuidv4(),
  version: z.int().nonnegative(),
  planRevision: revisionSchema,
  updatedAt: z.iso.datetime(),
})

function emptyFeedback(planId, planRevision, version) {
  return {
    schemaVersion: 1,
    planId,
    planRevision,
    version,
    instruction: '',
    comments: [],
    updatedAt: new Date().toISOString(),
  }
}

export async function initializeComments(files, revision) {
  await atomicWrite(files.comments, JSON.stringify(emptyFeedback(files.planId, revision, 0)))
}

function checkFeedback(feedback) {
  if (new Set(feedback.comments.map(item => item.id)).size !== feedback.comments.length
      || Buffer.byteLength(JSON.stringify(feedback)) > PLAN_LIMITS.maxFeedbackBytes) {
    throw new PlanError('invalidFeedback', 'Feedback contains duplicate IDs or exceeds 48 KiB')
  }
}

export async function readComments(files, doc, archivedVersion) {
  const text = await readText(files.comments, PLAN_LIMITS.maxFeedbackBytes)
  let saved
  try {
    saved = sidecar.parse(JSON.parse(text))
  } catch (error) {
    throw new PlanError('commentsError', `Invalid comments file: ${error.message}`)
  }
  if (saved.planId !== files.planId) throw new PlanError('commentsError', 'Mismatched comments file')
  checkFeedback(saved)
  // A logged revision request consumes its batch even if the host stops before the next save.
  if (saved.version <= archivedVersion) return emptyFeedback(files.planId, doc.revision, archivedVersion + 1)
  if (saved.planRevision === doc.revision) return saved
  const comments = saved.comments.map(item => relocate(item, doc.content))
  return { ...saved, comments, planRevision: doc.revision }
}

export async function saveComments(files, doc, current, feedback) {
  const now = new Date().toISOString()
  const comments = feedback.comments.map(item => {
    const previous = current.comments.find(entry => entry.id === item.id)
    const { start, end } = item.range
    let anchor
    if (item.status === 'orphan') {
      if (previous?.status !== 'orphan') throw new PlanError('anchor', 'Unknown orphaned comment')
      anchor = previous
    } else {
      anchor = anchorAt(doc.content, start, end)
      if (anchor.quote !== item.quote) throw new PlanError('anchor', 'Quote does not match the selection')
    }
    return {
      ...anchor,
      id: item.id,
      status: item.status,
      body: item.body,
      createdAt: previous?.createdAt ?? now,
      updatedAt: previous?.body === item.body ? previous.updatedAt : now,
    }
  })
  const saved = { ...current, comments, instruction: feedback.instruction, updatedAt: now, version: current.version + 1 }
  checkFeedback(saved)
  await atomicWrite(files.comments, JSON.stringify(saved), async () => {
    checkRevision(await readPlan(files), doc.revision)
  })
  return saved
}
