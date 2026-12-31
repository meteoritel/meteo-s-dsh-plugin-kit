import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { toolResult } from './tool-results.js'

const id = z.string().min(1)
const outcome = z.enum(['succeeded', 'failed', 'cancelled'])
const order = z.int().nonnegative()

const reference = z.object({
  parentCallId: id,
  attemptId: id.optional(),
  subCallId: id.optional(),
})

const attempt = z.object({
  name: id,
  order: order.optional(),
  dispatchOrder: order.optional(),
  readOnly: z.boolean().optional(),
})

const callErrors = {
  binding_rejected: { phase: 'binding', entered: false },
  prepare_rejected: { phase: 'prepare', entered: false },
  queue_dropped: { phase: 'prepare', entered: false },
  execute_error: { phase: 'execute', entered: true },
  spawn_failed: { phase: 'execute', entered: true },
  result_error: { phase: 'result' },
  transport: { phase: 'transport' },
  unknown: { phase: 'unknown' },
}

const error = z.object({
  kind: z.enum(Object.keys(callErrors)),
  reason: id,
  code: id.optional(),
}).transform(event => ({ ...event, ...callErrors[event.kind] }))

export const stages = ['accepted', 'program-parsed', 'executing', 'collecting']
export const programEnds = {
  returned: { script: 'completed' },
  outer_rejected: { script: 'not_started', phase: 'outer' },
  compile_error: { script: 'failed', phase: 'parse' },
  threw: { script: 'failed', phase: 'program' },
  exception: { script: 'failed', phase: 'unknown' },
  timeout: { script: 'failed' },
  abort: { script: 'cancelled' },
  transport: { script: 'unknown', phase: 'transport' },
}

// A registration can precede assignment of a host ID. Result-only records never create calls.
const binding = reference.extend({
  rootCallId: id,
  source: id,
  attempt: attempt.optional(),
  bodyInvoked: z.boolean().optional(),
  outcome: outcome.optional(),
  error: error.optional(),
  permissionValid: z.boolean().optional(),
  unchanged: z.boolean().optional(),
  processStarted: z.boolean().optional(),
  result: toolResult.optional(),
})

export const observation = z.object({
  root: z.object({
    rootCallId: id,
    source: id,
    outcome,
    code: id.optional(),
    reason: id.optional(),
    causeRef: reference.optional(),
    outputTruncated: z.boolean().optional(),
    environment: z.enum(['preserved', 'cleared']).optional(),
  }),
  program: z.array(z.object({
    source: id,
    kind: z.enum([...stages, ...Object.keys(programEnds), 'collect_error']),
    reason: id.optional(),
  })),
  coverage: z.object({
    source: id,
    attempts: z.enum(['complete', 'dispatch', 'unknown']),
    collection: z.enum(['complete', 'interrupted', 'unknown']),
  }),
  bindings: z.array(binding),
})

export function sources(records) {
  return [...new Set(records.map(record => record.source))].sort()
}

// Independent witnesses can agree on a field even when the rest of their records differ.
export function resolveEvidence(records, fields) {
  const facts = {}
  const conflicts = []
  for (const [field, select] of Object.entries(fields)) {
    const witnesses = records.filter(record => select(record) !== undefined)
    if (!witnesses.length) {
      continue
    }

    const first = select(witnesses[0])
    if (witnesses.every(record => isDeepStrictEqual(select(record), first))) {
      facts[field] = first
    } else {
      conflicts.push({ kind: 'conflict', field, sources: sources(witnesses) })
    }
  }
  return { facts, conflicts }
}

function groupByIdentity(records) {
  const aliases = new Map()
  for (const { attemptId, subCallId } of records) {
    if (!attemptId || !subCallId) {
      continue
    }
    if (aliases.has(subCallId) && aliases.get(subCallId) !== attemptId) {
      aliases.set(subCallId, null)
    } else {
      aliases.set(subCallId, attemptId)
    }
  }

  // Learn the links first: a result can be observed before the registration that links both IDs.
  const groups = new Map()
  const unlinked = []
  for (const record of records) {
    const { attemptId, subCallId } = record
    const linked = aliases.get(subCallId)
    if (!attemptId && (!subCallId || linked === null)) {
      unlinked.push(record)
      continue
    }

    const registration = attemptId ?? linked
    const identity = registration ? `attempt:${registration}` : `host:${subCallId}`
    if (!groups.has(identity)) {
      groups.set(identity, [])
    }
    groups.get(identity).push(record)
  }
  return { groups, unlinked, aliases }
}

export function correlateBindings({ root, bindings }) {
  const matching = bindings.filter(record => record.rootCallId === root.rootCallId)
  const calls = []
  const unlinked = []
  for (const records of Map.groupBy(matching, record => record.parentCallId).values()) {
    const grouped = groupByIdentity(records)
    unlinked.push(...grouped.unlinked)
    const siblings = []
    for (const group of grouped.groups.values()) {
      if (!group.some(record => record.attempt)) {
        unlinked.push(...group)
        continue
      }

      const { facts, conflicts } = resolveEvidence(group, {
        attemptId: record => record.attemptId,
        subCallId: record => record.subCallId,
        name: record => record.attempt?.name,
        order: record => record.attempt?.order,
        dispatchOrder: record => record.attempt?.dispatchOrder,
        readOnly: record => record.attempt?.readOnly,
        outcome: record => record.outcome,
        error: record => record.error,
        result: record => record.result,
        unchanged: record => record.unchanged,
        permissionValid: record => record.permissionValid,
        processStarted: record => record.processStarted,
      })
      if (grouped.aliases.get(facts.subCallId) === null) {
        conflicts.push({ kind: 'conflict', field: 'subCallId', sources: sources(group) })
        delete facts.subCallId
      }
      siblings.push({ parentCallId: group[0].parentCallId, facts, conflicts, records: group })
    }

    // Ranks only have meaning relative to other registrations from the same parent.
    const byOrder = Map.groupBy(siblings, call => call.facts.order)
    for (const [rank, peers] of byOrder) {
      if (rank === undefined || peers.length === 1) {
        continue
      }
      for (const peer of peers) {
        peer.conflicts.push({ kind: 'conflict', field: 'order', sources: sources(peer.records) })
        delete peer.facts.order
      }
    }
    const submitted = siblings.filter(call => call.facts.order !== undefined)
    const dispatched = siblings.filter(call => call.facts.order === undefined)
    submitted.sort((a, b) => a.facts.order - b.facts.order)
    dispatched.sort((a, b) => (a.facts.dispatchOrder ?? Infinity) - (b.facts.dispatchOrder ?? Infinity))
    calls.push(...submitted, ...dispatched)
  }
  const unique = new Map(unlinked.map(record => [JSON.stringify(record), record]))
  return { calls, unlinked: [...unique.values()] }
}
