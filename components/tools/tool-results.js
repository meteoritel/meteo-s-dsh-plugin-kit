import { z } from 'zod'

const path = z.string().min(1)
const stream = z.object({ truncated: z.boolean(), spillPath: path.optional() })
const foreground = z.object({
  kind: z.literal('foreground'),
  exitCode: z.int().nullable(),
  signal: z.string().nullable(),
  timedOut: z.boolean(),
  timeoutMs: z.number().optional(),
  aborted: z.boolean(),
  stopped: z.string().optional(),
  stdout: stream,
  stderr: stream,
  sandbox: z.object({
    mode: z.string(),
    denied: z.boolean(),
    enforcement: z.string().optional(),
    runnerFailed: z.boolean().optional(),
  }).optional(),
})

const jobId = z.string().min(1)
const jobResult = z.object({
  job: z.object({
    id: jobId,
    status: z.enum(['running', 'stopping', 'completed', 'failed', 'killed']),
  }),
  outcome: z.enum(['cancellation-requested', 'already-finished']).optional(),
})

const patch = z.object({
  phase: z.literal('commit'),
  cancelled: z.boolean(),
  operations: z.array(z.object({
    index: z.int().nonnegative(),
    kind: z.enum(['add', 'update', 'delete', 'move']),
    path,
    destination: path.optional(),
    status: z.enum(['completed', 'failed', 'unknown', 'skipped']),
    changes: z.array(z.object({ path })).optional(),
  })),
})

// Only structured operation and output references may cross into a receipt.
export const toolResult = z.union([
  foreground,
  z.object({ kind: z.literal('background'), jobId }),
  z.object({ kind: z.literal('promoted'), jobId, timeoutMs: z.number(), outputRef: z.string().optional() }),
  jobResult,
  patch,
  z.object({ path }),
])

function patchEffects({ operations, cancelled }) {
  const completed = operations.filter(operation => operation.status === 'completed')
  const changed = operations.some(operation => operation.changes?.length)
  const pending = new Set()
  for (const operation of operations) {
    if (operation.status === 'failed' || operation.status === 'unknown') {
      pending.add(operation.path)
      if (operation.destination) {
        pending.add(operation.destination)
      }
    }
  }

  let status = 'unknown'
  if (completed.length > 0 || changed) {
    status = completed.length === operations.length ? 'applied' : 'partial'
  } else if (!pending.size) {
    status = 'none'
  }
  return {
    status, cancelled, operations,
    completedOperations: completed.map(operation => operation.index),
    verifyPaths: [...pending],
  }
}

export function describeEffects({ name, result, readOnly, unchanged }, targetStarted, command) {
  if (name === 'apply_patch' && result?.phase === 'commit') {
    return patchEffects(result)
  }
  if ((name === 'write' || name === 'edit') && result?.path) {
    const operation = { index: 0, kind: name, path: result.path, status: 'completed' }
    return { status: 'applied', operations: [operation], completedOperations: [0] }
  }
  if (targetStarted === 'no' || readOnly || unchanged || command?.status === 'not_started') {
    return { status: 'none' }
  }
  return { status: 'unknown' }
}

function foregroundStatus({ timedOut, aborted, stopped, signal, exitCode }) {
  if (timedOut) {
    return 'timed_out'
  }
  if (aborted || stopped !== undefined || signal !== null) {
    return 'interrupted'
  }
  return exitCode === null ? 'unknown' : 'exited'
}

export function describeCommand({ name, result, processStarted, error }, targetStarted, processConflict) {
  if ((name === 'job_output' || name === 'job_kill') && result?.job) {
    const { id, status } = result.job
    const job = { jobId: id, status }
    if (result.outcome) {
      job.outcome = result.outcome
    }
    return { job }
  }
  if (name !== 'bash') {
    return {}
  }

  let started = 'unknown'
  if (!processConflict) {
    if (targetStarted === 'no' || processStarted === false || error?.kind === 'spawn_failed') {
      started = 'no'
    } else if (processStarted) {
      started = 'yes'
    }
  }

  if (result?.kind === 'background' || result?.kind === 'promoted') {
    const { kind, ...details } = result
    const job = { ...details, origin: kind, status: 'accepted' }
    return { job, command: { status: 'pending', processStarted: started } }
  }
  if (result?.kind === 'foreground') {
    const status = foregroundStatus(result)
    const exitObserved = result.exitCode !== null || result.signal !== null
    const runnerError = result.sandbox?.runnerFailed || result.sandbox?.denied
    if (!processConflict && started === 'unknown' && exitObserved && !runnerError) {
      started = 'yes'
    }
    return { command: { ...result, status, processStarted: started } }
  }
  const status = started === 'no' ? 'not_started' : 'unknown'
  return { command: { status, processStarted: started } }
}
