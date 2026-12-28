import { z } from 'zod'
import { digest, parseFeedback, planRef, RECEIPT_PREFIX, refSchema, requestSchema, sameRef } from './protocol.js'

const delivery = {
  decision: z.enum(['approve', 'revise']).optional(), batchId: z.uuidv4(), messageId: z.string().min(1),
  feedbackDigest: z.string().regex(/^[a-f0-9]{64}$/),
}
const identity = { requestId: requestSchema, ref: refSchema }
const receipt = z.union([
  z.strictObject({ ...identity, outcome: z.enum(['approved', 'revision', 'dismissed']) }),
  z.strictObject({ ...identity, ...delivery, outcome: z.enum(['approved', 'revision']) }),
])
const reviewSchema = z.strictObject({
  ref: refSchema, seq: z.int(), rootCallId: z.string().optional(), parentCallId: z.string().optional(),
  outcome: z.enum(['submitted', 'approved', 'revision', 'dismissed', 'unconfirmed', 'failed']),
  requestId: requestSchema.optional(), ...z.object(delivery).partial().shape,
  queued: z.boolean(), admitted: z.boolean(), outerPending: z.boolean(),
})
const viewSchema = z.strictObject({ active: z.boolean(), reviews: z.array(reviewSchema) })
const stateSchema = z.strictObject({
  sessionId: z.string(), preset: z.string().nullable(), epoch: z.int(), turn: z.int().nullable(),
  entered: z.boolean(),
  view: viewSchema, calls: z.array(z.strictObject({ seq: z.int(), rawDigest: z.string(), turn: z.int().nullable() })),
  batches: z.array(z.string()),
})

function replace(state, current, changes) {
  const reviews = state.view.reviews.map(row => row === current ? { ...row, ...changes } : row)
  return { ...state, view: { ...state.view, reviews } }
}

function submit(state, { type, data, seq }) {
  if (data.name !== 'exit_plan_mode') return state
  const nested = type !== 'tool/call'
  const callId = nested ? data.subCallId : data.callId
  const duplicate = state.view.reviews.find(row => row.ref.callId === callId)
  if (duplicate) return replace(state, duplicate, { outcome: 'unconfirmed', admitted: false })
  let args = data.arguments
  if (!nested) {
    try { args = JSON.parse(args) } catch { return state }
  }
  if (typeof callId !== 'string' || !callId || typeof args?.plan !== 'string' || !/^#\s+\S/.test(args.plan.trim())) return state
  if (nested && (!data.rootCallId || !data.parentCallId || data.rootCallId === callId)) return state
  const row = {
    ref: planRef(state.sessionId, callId, args.plan), seq, outcome: 'submitted',
    queued: false, admitted: false, outerPending: nested,
    ...nested && { rootCallId: data.rootCallId, parentCallId: data.parentCallId },
  }
  const call = { seq, rawDigest: digest(args.plan), turn: nested ? state.turn : data.turn }
  return { ...state, calls: [...state.calls, call], view: { ...state.view, reviews: [...state.view.reviews, row] } }
}

function readReceipt(content) {
  const blocks = content.filter(block => block.type === 'text' && block.text.startsWith(RECEIPT_PREFIX))
  if (blocks.length !== 1) return null
  let parsed
  try { parsed = JSON.parse(blocks[0].text.slice(RECEIPT_PREFIX.length)) } catch { return null }
  const checked = receipt.safeParse(parsed)
  return checked.success ? checked.data : null
}

function matchesDelivery(row, key) {
  return (row.decision ?? 'revise') === (key.decision ?? 'revise') && row.requestId === key.requestId &&
    row.batchId === key.batchId && row.messageId === key.messageId &&
    row.feedbackDigest === key.feedbackDigest && sameRef(row.ref, key.ref)
}

function settle(state, { type, data }) {
  const nested = type === 'tool/ptc-dispatch'
  const result = nested ? data : data.message
  const callId = nested ? data.subCallId : result.toolCallId
  if (!nested && (result.source.kind !== 'tool' || result.source.callId !== callId)) return state
  const row = state.view.reviews.find(item => item.ref.callId === callId)
  if (!row) {
    if (nested || !state.view.reviews.some(item => item.rootCallId === callId)) return state
    const reviews = state.view.reviews.map(item => {
      if (item.rootCallId !== callId) return item
      if (!item.outerPending) return { ...item, outcome: 'unconfirmed' }
      if (result.isError || item.parentCallId !== callId || item.outcome === 'submitted') {
        return { ...item, outerPending: false, outcome: 'failed' }
      }
      return { ...item, outerPending: false }
    })
    return { ...state, view: { ...state.view, reviews } }
  }
  if (row.outcome !== 'submitted' || Boolean(row.rootCallId) !== nested) return replace(state, row, { outcome: 'unconfirmed' })
  if (nested && (data.name !== 'exit_plan_mode' || data.rootCallId !== row.rootCallId || data.parentCallId !== row.parentCallId ||
      typeof data.arguments?.plan !== 'string' || digest(data.arguments.plan) !== state.calls.find(call => call.seq === row.seq).rawDigest)) {
    return replace(state, row, { outcome: 'unconfirmed' })
  }
  const key = readReceipt(result.content)
  const consistent = key && sameRef(row.ref, key.ref) &&
    !state.view.reviews.some(other => other !== row && other.requestId === key.requestId) &&
    (key.outcome === 'revision' ? result.isError && data.error?.code === 'PLAN_REVISION_REQUESTED' : result.isError === false) &&
    (key.batchId || row.queued ? row.queued && matchesDelivery(row, key) : true)
  if (!consistent) return replace(state, row, { outcome: result.isError ? 'failed' : 'unconfirmed' })
  return replace(state, row, key)
}

function trackMessage(state, message, admission) {
  const key = parseFeedback(message)
  if (!key) return state
  const row = state.view.reviews.find(item => sameRef(item.ref, key.ref))
  if (!row) return state
  if (admission) {
    if (!matchesDelivery(row, key) || !row.queued || row.admitted) return state
    if (row.outcome === 'submitted' || row.outerPending) return replace(state, row, { admitted: true, outcome: 'unconfirmed' })
    return replace(state, row, { admitted: true })
  }
  if (row.outcome !== 'submitted' || matchesDelivery(row, key)) return state
  if (row.queued || state.batches.includes(key.batchId)) return replace(state, row, { outcome: 'unconfirmed' })
  return { ...replace(state, row, { ...key, queued: true }), batches: [...state.batches, key.batchId] }
}

export const projection = {
  key: 'meteoPlanReview', stateVersion: 5, stateSchema,
  init: header => ({ sessionId: header.id, preset: header.agentPreset ?? null, epoch: 0, turn: null,
    entered: false, calls: [], batches: [], view: { active: false, reviews: [] } }),
  apply(state, event) {
    const { type, data, seq } = event
    switch (type) {
      case 'turn/start': return { ...state, turn: data.turn }
      case 'turn/end': return { ...state, turn: null }
      case 'agent-preset/selected': return { ...state, preset: data.agentPreset, epoch: seq }
      case 'command/run': return data.name === 'plan' ? { ...state, epoch: seq } : state
      case 'plan/mode': return { ...state, epoch: seq, entered: state.entered || data.active,
        view: state.view.active === data.active ? state.view : { ...state.view, active: data.active } }
      case 'tool/call': case 'tool/ptc-dispatch-start': return submit(state, event)
      case 'tool/result': case 'tool/ptc-dispatch': return settle(state, event)
      case 'agent/inbox/spliced': {
        if (data.target !== 'next-step') return state
        let updated = state
        for (const message of data.inserted) updated = trackMessage(updated, message, false)
        return updated
      }
      case 'user/message': return trackMessage(state, data, true)
      default: return state
    }
  },
  wire: { viewSchema, summary: false, view: state => state.view },
}
