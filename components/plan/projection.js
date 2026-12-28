import { z } from 'zod'
import { feedbackSchema, revisionSchema } from './comments.js'
import { DECISION_SOURCE } from './protocol.js'

const receipt = z.strictObject({
  planId: z.uuidv4(), sessionId: z.string().regex(/^[\w-]+$/), revision: revisionSchema, title: z.string(),
  operation: z.enum(['plan_file_write', 'plan_file_edit', 'plan_file_submit']),
})
const decisionSchema = feedbackSchema.extend({
  type: z.literal('plan-file-decision'), decision: z.enum(['approve', 'revise']),
  requestId: z.uuidv4(), planId: z.uuidv4(), revision: revisionSchema, version: z.int().nonnegative(),
  directive: z.string(), implicit: z.boolean(),
})
const viewSchema = z.strictObject({
  phase: z.enum(['drafting', 'pending_approval', 'revision_requested', 'approved_executing', 'execution_ended', 'withdrawn']),
  planId: z.uuidv4().nullable(), title: z.string(), revision: revisionSchema.nullable(),
  queued: z.uuidv4().nullable(), submitted: z.boolean(), exitReady: z.boolean(), turn: z.int().nonnegative().nullable(),
})
const stateSchema = z.strictObject({
  active: z.boolean(), owner: z.string().nullable(), view: viewSchema,
  outer: z.string().nullable(), calls: z.array(z.strictObject({ id: z.string(), name: z.string() })),
  queue: decisionSchema.nullable(), queuedAt: z.strictObject({
    target: z.enum(['next-step', 'next-turn']), index: z.int().nonnegative(),
  }).nullable(), history: z.array(decisionSchema),
})

function initial() {
  return {
    active: false, owner: null, outer: null, calls: [], queue: null, queuedAt: null, history: [],
    view: { phase: 'withdrawn', planId: null, title: '', revision: null, queued: null, submitted: false, exitReady: false, turn: null },
  }
}

function update(state, changes) {
  return { ...state, view: { ...state.view, ...changes } }
}

export function isDraft(view) {
  return (view.phase === 'drafting' || view.phase === 'revision_requested') && !view.submitted
}

export function pinned(view) {
  return view.phase === 'approved_executing' || view.phase === 'execution_ended'
}

function changeMode(state, active) {
  if (active === state.active) return state
  if (active) {
    const cycle = pinned(state.view) ? initial() : state
    return update({ ...cycle, active }, { phase: 'drafting', submitted: false, exitReady: false, turn: null })
  }
  const phase = state.view.exitReady ? 'pending_approval' : 'withdrawn'
  return update({ ...state, active, outer: null }, { phase, submitted: false, exitReady: false })
}

function resultOf(state, event) {
  const { data } = event
  const nested = event.type === 'tool/ptc-dispatch'
  const result = nested ? data : data.message
  const id = nested ? data.subCallId : result.toolCallId
  if (!nested && state.outer === id) {
    return update({ ...state, outer: null }, { submitted: !result.isError })
  }
  const call = state.calls.find(item => item.id === id)
  if (!call) return state
  const settled = { ...state, calls: state.calls.filter(item => item !== call) }
  if (result.isError || !state.active || !isDraft(state.view)) return settled
  const parsed = receipt.safeParse(data.meta?.meteoPlanFile)
  if (!parsed.success || parsed.data.operation !== call.name || (nested && data.name !== call.name)) return settled
  const { planId, revision, title, sessionId } = parsed.data
  if (state.view.planId ? state.view.planId !== planId : call.name !== 'plan_file_write') return settled
  const submitted = call.name === 'plan_file_submit'
  const outer = submitted && nested ? data.rootCallId : null
  return update({ ...settled, owner: sessionId, outer }, { planId, revision, title, submitted })
}

export function parseDecision(message) {
  if (message.source.kind !== DECISION_SOURCE || message.source.form !== 'notice' || message.content.length !== 1) return null
  const [block] = message.content
  if (block.type !== 'text') return null
  let packet
  try {
    packet = JSON.parse(block.text)
  } catch {
    return null
  }
  const parsed = decisionSchema.safeParse(packet)
  return parsed.success ? parsed.data : null
}

function clearQueue(state) {
  return update({ ...state, queue: null, queuedAt: null }, { queued: null })
}

function track(state, message, admitted, placement = null) {
  const packet = parseDecision(message)
  if (!packet || packet.planId !== state.view.planId || state.history.some(item => item.requestId === packet.requestId)) return state
  const approving = packet.decision === 'approve'
  if (approving ? state.view.phase !== 'pending_approval' : !state.active) return state
  if (!admitted) {
    if (packet.implicit) return state
    if (state.queue) {
      if (state.queue.requestId !== packet.requestId || JSON.stringify(state.queue) !== JSON.stringify(packet)) return state
      return placement ? { ...state, queuedAt: placement } : state
    }
    return update({ ...state, queue: packet, queuedAt: placement }, { queued: packet.requestId })
  }
  if (packet.implicit) {
    if (!approving || state.queue) return state
  } else if (state.queue?.requestId !== packet.requestId || JSON.stringify(packet) !== JSON.stringify(state.queue)) {
    return state
  }
  return update({ ...state, queue: null, queuedAt: null, history: [...state.history, packet] }, {
    phase: approving ? 'approved_executing' : 'revision_requested', revision: packet.revision, queued: null,
  })
}

export const projection = {
  key: 'meteoPlanFile', stateVersion: 3, stateSchema, init: initial,
  apply(state, event) {
    const { type, data } = event
    switch (type) {
      case 'plan/mode': return changeMode(state, data.active)
      case 'tool/call':
      case 'tool/ptc-dispatch-start': {
        if (!state.active || !['plan_file_write', 'plan_file_edit', 'plan_file_submit'].includes(data.name)) return state
        const id = type === 'tool/call' ? data.callId : data.subCallId
        return { ...state, calls: [...state.calls, { id, name: data.name }] }
      }
      case 'tool/result':
      case 'tool/ptc-dispatch': return resultOf(state, event)
      case 'agent/inbox/spliced': {
        const { target, start, removedCount = 0, inserted, outcome } = data
        let next = state
        if (next.queuedAt?.target === target) {
          const { index } = next.queuedAt
          if (index >= start && index < start + removedCount) {
            next = outcome === 'canceled' ? clearQueue(next) : { ...next, queuedAt: null }
          } else if (index >= start) {
            next = { ...next, queuedAt: { target, index: index + inserted.length - removedCount } }
          }
        }
        for (const [offset, message] of inserted.entries()) {
          next = track(next, message, false, { target, index: start + offset })
        }
        return next
      }
      case 'user/message': return track(state, data, true)
      case 'turn/end': {
        let next = state
        if (next.queue && !next.queuedAt) next = clearQueue(next)
        if (next.view.phase === 'approved_executing') return update(next, { phase: 'execution_ended' })
        if (!next.view.submitted) return next
        if (next.outer || data.reason.kind !== 'completed') {
          return update({ ...next, outer: null }, { submitted: false, exitReady: false })
        }
        return update(next, { exitReady: true, turn: data.turn })
      }
      default: return state
    }
  },
  wire: { viewSchema, summary: false, view: state => state.view },
}
