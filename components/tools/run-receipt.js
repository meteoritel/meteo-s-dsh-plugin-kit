import { correlateBindings, observation, programEnds, resolveEvidence, sources, stages } from './run-evidence.js'
import { describeCommand, describeEffects } from './tool-results.js'

function programState({ root, program }, hasAttempts) {
  const lastStage = stages.findLast(stage => program.some(event => event.kind === stage))
  const { facts, conflicts: gaps } = resolveEvidence(program, {
    end: event => Object.hasOwn(programEnds, event.kind) ? event.kind : undefined,
    reason: event => event.reason,
  })
  const { end } = facts
  const collectedError = program.some(event => event.kind === 'collect_error')
  const executing = lastStage === 'executing' || lastStage === 'collecting'
  const invalidRejection = end === 'outer_rejected' && (hasAttempts || lastStage)
  const invalidCompile = end === 'compile_error' && (hasAttempts || executing || lastStage === 'program-parsed')
  let script = programEnds[end]?.script ?? 'unknown'
  if (invalidRejection || invalidCompile) {
    gaps.push({ kind: 'conflict', field: 'script', sources: sources(program) })
    script = 'unknown'
  } else if (script === 'unknown' && !gaps.length) {
    gaps.push({ kind: 'missing', field: 'script', sources: [root.source] })
  }

  const state = { script, lastStage, gaps }
  if ((!end || end === 'returned') && root.outcome === 'succeeded' && !collectedError) {
    return state
  }

  let phase = programEnds[end]?.phase ?? 'unknown'
  if (collectedError && (!end || end === 'returned')) {
    phase = 'collect'
  } else if ((end === 'timeout' || end === 'abort') && executing) {
    phase = lastStage === 'executing' ? 'program' : 'collect'
  }
  if (phase === 'unknown') {
    gaps.push({ kind: 'missing', field: 'failure.phase', sources: sources([root, ...program]) })
  }
  let reason = facts.reason ?? root.reason
  if (end === 'timeout') {
    reason = 'timeout'
  } else if (!reason && collectedError) {
    reason = 'collect_error'
  }
  if (!reason && end && end !== 'returned') {
    reason = end
  }
  return { ...state, failure: { phase, reason: reason ?? 'unknown' } }
}

function startEvidence(records) {
  const witnesses = []
  for (const { source, bodyInvoked, error } of records) {
    if (bodyInvoked !== undefined) {
      witnesses.push({ source, entered: bodyInvoked })
    }
    if (error?.entered !== undefined) {
      witnesses.push({ source, entered: error.entered })
    }
  }
  const { facts, conflicts } = resolveEvidence(witnesses, { targetStarted: record => record.entered })
  let targetStarted = 'unknown'
  if (facts.targetStarted !== undefined) {
    targetStarted = facts.targetStarted ? 'yes' : 'no'
  }
  return { targetStarted, conflicts, sources: sources(witnesses) }
}

function failureOf({ error, outcome }) {
  if (error) {
    return { phase: error.phase, reason: error.reason }
  }
  if (outcome === 'failed' || outcome === 'cancelled') {
    return { phase: 'unknown', reason: outcome }
  }
}

const pendingJobStates = ['accepted', 'running', 'stopping']

function action(action, scope, reason) {
  return { action, scope, reason }
}

function mustStop(reason) {
  return reason === 'permission_denied' || reason === 'user_cancelled'
}

function callRecovery(call, facts, incomplete) {
  const { ref, state, failure, toolOutcome, effects, command, job } = call
  if (command?.sandbox?.denied || facts.permissionValid === false) {
    return action('stop', ref, 'permission_denied')
  }
  if (mustStop(failure?.reason) || toolOutcome === 'cancelled' || effects.cancelled) {
    return action('stop', ref, failure?.reason ?? 'cancelled')
  }
  if (job && pendingJobStates.includes(job.status)) {
    return action('follow_job', { jobId: job.jobId }, job.status)
  }
  if (incomplete) {
    return action('verify', ref, 'missing_or_conflicting_evidence')
  }
  if (effects.status === 'partial' || (failure && effects.status !== 'none')) {
    return action('verify', ref, 'changes')
  }
  if (state === 'not_started' && failure?.reason === 'invalid_input'
      && (failure.phase === 'binding' || failure.phase === 'prepare')) {
    return action('fix_input', ref, failure.phase)
  }
  if (state === 'not_started' && failure?.phase === 'transport') {
    if (facts.permissionValid && !facts.result && toolOutcome !== 'succeeded') {
      return action('retry_local', ref, 'transport')
    }
    return action('verify', ref, 'conflicting_transport_evidence')
  }
  if (failure) {
    return action('inspect_result', ref, failure.reason)
  }
  if (command?.sandbox?.runnerFailed) {
    return action('inspect_result', ref, 'runner_failed')
  }
  if (command?.status === 'exited' && command.exitCode !== 0) {
    return action('inspect_result', ref, 'nonzero_exit')
  }
  if (command && command.status !== 'exited') {
    return action('verify', ref, command.status)
  }
  if (job?.status === 'failed' || job?.status === 'killed') {
    return action('inspect_result', { jobId: job.jobId }, job.status)
  }
  return action('continue', ref, 'result_available')
}

function callRef(rootCallId, { parentCallId, attemptId, subCallId }) {
  const ref = { rootCallId, parentCallId }
  if (attemptId) {
    ref.attemptId = attemptId
  }
  if (subCallId) {
    ref.subCallId = subCallId
  }
  return ref
}

function missingEvidence(call, facts) {
  const fields = []
  if (call.targetStarted === 'unknown') {
    fields.push('targetStarted')
  }
  if (!facts.outcome && call.state !== 'not_started') {
    fields.push('outcome')
  }
  if (call.state === 'not_started' && !call.failure) {
    fields.push('failure')
  }
  if (call.command?.status === 'unknown') {
    fields.push('command.status')
  }
  if (!call.command && !call.job && call.effects.status === 'unknown') {
    fields.push('effects')
  }
  if (call.failure?.phase === 'transport' && call.targetStarted === 'no' && facts.permissionValid === undefined) {
    fields.push('permissionValid')
  }
  if (call.failure?.phase === 'unknown') {
    fields.push('failure.phase')
  }
  if (facts.order === undefined) {
    fields.push('order')
  }
  return fields
}

function summarizeCall(rootCallId, { parentCallId, facts, records, conflicts }) {
  const { order, dispatchOrder, outcome, error } = facts
  const ref = callRef(rootCallId, { parentCallId, ...facts })
  const start = startEvidence(records)
  const { targetStarted } = start
  const gaps = [...conflicts, ...start.conflicts]
  if (facts.processStarted && (targetStarted === 'no' || error?.kind === 'spawn_failed')) {
    gaps.push({ kind: 'conflict', field: 'processStarted', sources: sources(records) })
  }
  const processConflict = gaps.some(gap => gap.field === 'processStarted')
  const commandFacts = describeCommand(facts, targetStarted, processConflict)
  const effects = describeEffects(facts, targetStarted, commandFacts.command)
  const changed = effects.status === 'applied' || effects.status === 'partial'
  if (changed && (targetStarted === 'no' || facts.readOnly || facts.unchanged)) {
    effects.status = 'unknown'
    gaps.push({ kind: 'conflict', field: 'effects', sources: sources(records) })
  }

  let state = 'unknown'
  if (targetStarted === 'no') {
    state = 'not_started'
  } else if (targetStarted === 'yes' && !conflicts.some(gap => gap.field === 'outcome')) {
    state = outcome ?? 'started'
  }
  const call = {
    ref, name: facts.name ?? 'unknown',
    state, targetStarted, toolOutcome: outcome ?? 'unknown',
    effects, ...commandFacts,
    audit: {
      lastStage: targetStarted === 'yes' ? 'started' : 'planned',
      startSources: start.sources,
      outcomeSources: sources(records.filter(record => record.outcome)),
      sources: sources(records),
    },
  }
  const failure = failureOf(facts)
  if (failure) {
    call.failure = failure
    if (error?.code) {
      call.audit.code = error.code
    }
  }

  if (order !== undefined) {
    call.order = order
    call.orderSource = 'submission'
  } else if (dispatchOrder !== undefined) {
    call.order = dispatchOrder
    call.orderSource = 'dispatch'
  } else {
    call.orderSource = 'unknown'
  }

  for (const field of missingEvidence(call, facts)) {
    if (!gaps.some(gap => gap.field === field)) {
      gaps.push({ kind: 'missing', field, sources: call.audit.sources })
    }
  }
  const incomplete = gaps.some(gap => gap.kind === 'conflict' || !['order', 'failure.phase'].includes(gap.field))
  call.next = callRecovery(call, facts, incomplete)
  return { call, gaps: gaps.map(gap => ({ ...gap, scope: ref })) }
}

function rootRecovery(root, scope, incomplete) {
  const { failure, outcome } = root
  if (outcome === 'cancelled' || root.script === 'cancelled' || mustStop(failure?.reason)) {
    return action('stop', scope, failure?.reason ?? 'cancelled')
  }
  if (incomplete) {
    return action('verify', scope, 'evidence_gap')
  }
  if (!failure) {
    return
  }
  if (failure.phase === 'parse' || (failure.phase === 'outer' && failure.reason === 'invalid_input')) {
    return action('fix_input', scope, failure.phase)
  }
  return action('inspect_result', scope, failure.reason)
}

// A Job can be observed by several parallel calls. A late running sample cannot reopen it.
function summarizeJobs(calls) {
  const gaps = []
  const next = []
  const jobs = calls.filter(call => call.job)
  for (const [jobId, group] of Map.groupBy(jobs, call => call.job.jobId)) {
    const terminal = group.filter(call => !pendingJobStates.includes(call.job.status))
    const states = new Set(terminal.map(call => call.job.status))
    if (states.size > 1) {
      const witnesses = terminal.flatMap(call => call.audit.sources)
      gaps.push({ kind: 'conflict', field: 'job.status', scope: { jobId }, sources: [...new Set(witnesses)].sort() })
      next.push(action('verify', { jobId }, 'job.status'))
      continue
    }

    if (terminal.length) {
      const failed = terminal.find(call => call.next.action === 'inspect_result')
      if (failed) {
        next.push(failed.next)
      }
      continue
    }
    const pending = group.filter(call => call.next.action === 'follow_job')
    const latest = pendingJobStates.findLast(status => pending.some(call => call.job.status === status))
    if (latest) {
      next.push(action('follow_job', { jobId }, latest))
    }
  }
  return { next, gaps }
}

function pendingActions(root, calls, gaps, jobs) {
  const scope = { rootCallId: root.rootCallId }
  const next = []
  const recovery = rootRecovery(root, scope, gaps.some(gap => !gap.scope.parentCallId))
  if (recovery) {
    next.push(recovery)
  }
  for (const gap of gaps) {
    if (gap.next) {
      next.push(gap.next)
    }
  }
  for (const call of calls) {
    if (!call.next.scope.jobId && call.next.action !== 'continue') {
      next.push(call.next)
    }
  }
  next.push(...jobs.next)
  if (!next.length) {
    next.push(action('continue', scope, 'results_available'))
  }
  return next
}

// A receipt is a closed snapshot. Later Job observations belong to their own root call.
export function summarizeRun(input) {
  const snapshot = observation.parse(input)
  const { root: outer, coverage, program } = snapshot
  const { rootCallId, outcome, ...audit } = outer
  const grouped = correlateBindings(snapshot)
  const hasAttempts = grouped.calls.length > 0 || grouped.unlinked.length > 0
  const { script, lastStage, failure, gaps: programGaps } = programState(snapshot, hasAttempts)
  const scope = { rootCallId }
  const gaps = programGaps.map(gap => ({ ...gap, scope }))
  if (coverage.attempts !== 'complete' || coverage.collection !== 'complete') {
    gaps.push({ kind: 'missing', field: 'coverage', scope, sources: [coverage.source] })
  }

  for (const record of grouped.unlinked) {
    const scope = callRef(rootCallId, record)
    const failure = failureOf(record)
    const gap = { kind: 'unlinked', field: 'identity', scope, sources: [record.source] }
    gap.targetStarted = startEvidence([record]).targetStarted
    if (record.attempt) {
      gap.name = record.attempt.name
    }
    if (failure) {
      gap.failure = failure
    }
    gap.next = mustStop(failure?.reason)
      ? action('stop', scope, failure.reason)
      : action('verify', scope, 'identity')
    gaps.push(gap)
  }
  const calls = []
  for (const group of grouped.calls) {
    const entry = summarizeCall(rootCallId, group)
    calls.push(entry.call)
    gaps.push(...entry.gaps)
  }

  const root = {
    rootCallId, outcome, script,
    audit: { ...audit, programSources: sources(program), coverage },
    callsComplete: !gaps.some(gap => ['coverage', 'identity', 'order', 'subCallId'].includes(gap.field)),
  }
  if (lastStage) {
    root.audit.lastStage = lastStage
  }
  if (failure) {
    root.failure = failure
  }
  const jobs = summarizeJobs(calls)
  root.next = pendingActions(root, calls, gaps, jobs)
  return { root, calls, gaps: [...gaps, ...jobs.gaps] }
}
