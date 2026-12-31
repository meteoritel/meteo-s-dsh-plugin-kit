import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeRun } from '../../components/tools/run-receipt.js'

const root = { rootCallId: 'run', source: 'host', outcome: 'succeeded' }
const coverage = { source: 'collector', attempts: 'complete', collection: 'complete' }
const runtime = kind => ({ source: 'runtime', kind })
const ref = { rootCallId: 'run', parentCallId: 'run' }

function run(bindings, changes = {}) {
  return summarizeRun({ root, program: [runtime('returned')], coverage, bindings, ...changes })
}

function attempt(name, order, evidence = {}) {
  return {
    ...ref, source: 'registry', subCallId: `call-${order}`, attempt: { name, order },
    ...evidence,
  }
}

function success(name, order, result) {
  return attempt(name, order, { bodyInvoked: true, outcome: 'succeeded', result })
}

const saved = success('write', 1, { path: 'notes.md', before: null, after: 'file contents' })
const foreground = {
  kind: 'foreground', exitCode: 0, signal: null, timedOut: false, aborted: false, timeoutMs: 1000,
  stdout: { text: 'stdout body', truncated: false },
  stderr: { text: 'stderr body', truncated: true, spillPath: '/spill' },
}

test('outer rejection, compile error and opaque exception have distinct recovery scopes', () => {
  const failed = { ...root, outcome: 'failed', code: 'CODE_RUN_FAILED' }
  for (const [program, script, phase, action] of [
    [[{ ...runtime('outer_rejected'), reason: 'invalid_input' }], 'not_started', 'outer', 'fix_input'],
    [[runtime('accepted'), runtime('compile_error')], 'failed', 'parse', 'fix_input'],
    [[runtime('exception')], 'failed', 'unknown', 'verify'],
    [[], 'unknown', 'unknown', 'verify'],
  ]) {
    const receipt = run([], { root: failed, program })
    assert.equal(receipt.root.script, script)
    assert.equal(receipt.root.failure.phase, phase)
    assert.equal(receipt.root.next[0].action, action)
    assert.deepEqual(receipt.root.next[0].scope, { rootCallId: 'run' })
    assert.deepEqual(receipt.calls, [])
    assert.equal(receipt.gaps.some(gap => gap.field === 'failure.phase'), phase === 'unknown')
  }
})

test('catches binding rejections without inventing host IDs or turning the script into a failure', () => {
  const rejected = {
    ...ref, source: 'snapshot', attempt: { name: 'read', order: 1 },
    error: { kind: 'binding_rejected', reason: 'invalid_input' },
  }
  const known = run([{ ...rejected, attemptId: 'a' }])
  assert.equal(known.root.script, 'completed')
  assert.equal(known.root.failure, undefined)
  assert.deepEqual(known.calls[0].ref, { ...ref, attemptId: 'a' })
  assert.equal(known.calls[0].state, 'not_started')
  assert.equal(known.calls[0].failure.phase, 'binding')
  assert.equal(known.calls[0].next.action, 'fix_input')

  const unknown = run([rejected])
  assert.equal(unknown.root.script, 'completed')
  assert.equal(unknown.root.callsComplete, false)
  assert.deepEqual(unknown.calls, [])
  assert.equal(unknown.gaps[0].failure.phase, 'binding')
  assert.equal(unknown.gaps[0].targetStarted, 'no')
  assert.equal(unknown.root.next[0].action, 'verify')
  assert.equal(Object.hasOwn(unknown.gaps[0].scope, 'subCallId'), false)
})

test('uses start evidence, never the error code or the outcome, to locate an input error', () => {
  const invalid = { reason: 'invalid_input', code: 'INVALID_ARGS' }
  const { calls, gaps } = run([
    attempt('bash', 1, { outcome: 'failed', error: { ...invalid, kind: 'prepare_rejected' } }),
    attempt('bash', 2, { outcome: 'failed', error: { ...invalid, kind: 'execute_error' }, processStarted: false }),
    attempt('bash', 3, { outcome: 'failed' }),
  ])
  assert.deepEqual(calls.map(call => call.targetStarted), ['no', 'yes', 'unknown'])
  assert.deepEqual(calls.map(call => call.state), ['not_started', 'failed', 'unknown'])
  assert.deepEqual(calls.map(call => call.toolOutcome), ['failed', 'failed', 'failed'])
  assert.deepEqual(calls.map(call => call.failure.phase), ['prepare', 'execute', 'unknown'])
  assert.deepEqual(calls.map(call => call.command.status), ['not_started', 'not_started', 'unknown'])
  assert.equal(calls[0].next.action, 'fix_input')
  assert.equal(calls[2].next.action, 'verify')
  assert.ok(gaps.some(gap => gap.scope.subCallId === 'call-3' && gap.field === 'targetStarted'))
})

test('associates both IDs before ordering parallel calls, isolating parents and foreign roots', () => {
  const first = { ...ref, source: 'submit', attemptId: 'a', attempt: { name: 'read', order: 1, readOnly: true } }
  const link = { ...ref, source: 'dispatch', attemptId: 'a', subCallId: 'opaque:92' }
  const second = attempt('read', 2, { bodyInvoked: true, unchanged: true })
  const failure = { ...ref, source: 'tool', subCallId: second.subCallId, outcome: 'failed',
    error: { kind: 'execute_error', reason: 'io', code: 'NOT_FOUND' } }
  const success = { ...ref, source: 'tool', subCallId: link.subCallId, bodyInvoked: true, outcome: 'succeeded' }
  const bindings = [second, failure, success, link, first, link, failure,
    { ...failure, rootCallId: 'foreign', outcome: 'cancelled' },
    { ...second, parentCallId: 'nested', outcome: 'succeeded' },
  ]
  const before = structuredClone(bindings)
  const receipt = run(bindings)
  assert.deepEqual(bindings, before)
  assert.deepEqual(receipt.gaps, [])
  assert.equal(receipt.root.callsComplete, true)
  assert.deepEqual(receipt.calls.map(call => call.state), ['succeeded', 'failed', 'succeeded'])
  assert.deepEqual(receipt.calls[0].ref, { ...ref, attemptId: 'a', subCallId: 'opaque:92' })
  assert.deepEqual(receipt.calls[0].audit.startSources, ['tool'])
  assert.deepEqual(receipt.calls[1].audit.outcomeSources, ['tool'])
  assert.equal(receipt.calls[1].audit.code, 'NOT_FOUND')
  assert.equal(receipt.calls[2].ref.parentCallId, 'nested')
  assert.equal(receipt.root.script, 'completed')
  assert.deepEqual(receipt.root.next, [receipt.calls[1].next])
})

test('reports conflicting witnesses independently of arrival order and leaves orphans unassigned', () => {
  const one = success('read', 1)
  const other = { ...ref, subCallId: one.subCallId, source: 'policy', bodyInvoked: false, outcome: 'failed' }
  const orphan = { ...other, subCallId: 'missing' }
  const receipt = run([one, other, orphan])
  assert.deepEqual(run([orphan, other, one, one]), receipt)
  assert.equal(receipt.calls.length, 1)
  const [call] = receipt.calls
  assert.equal(call.targetStarted, 'unknown')
  assert.equal(call.toolOutcome, 'unknown')
  assert.equal(call.state, 'unknown')
  assert.equal(call.next.action, 'verify')
  const conflict = receipt.gaps.find(gap => gap.kind === 'conflict' && gap.field === 'targetStarted')
  assert.deepEqual(conflict.sources, ['policy', 'registry'])
  assert.ok(receipt.gaps.some(gap => gap.kind === 'unlinked' && gap.scope.subCallId === 'missing'))
})

test('keeps dispatch order distinct from submission and never assumes an empty log is complete', () => {
  const partial = { ...coverage, attempts: 'dispatch' }
  const { calls, root: summary, gaps } = run([
    attempt('read', 1, { attempt: { name: 'read', dispatchOrder: 8 } }),
    attempt('read', 2, { attempt: { name: 'read', dispatchOrder: 4 } }),
  ], { coverage: partial })
  assert.deepEqual(calls.map(call => call.order), [4, 8])
  assert.equal(calls[0].orderSource, 'dispatch')
  assert.equal(calls[0].audit.lastStage, 'planned')
  assert.equal(calls[0].targetStarted, 'unknown')
  assert.equal(summary.callsComplete, false)
  assert.ok(gaps.some(gap => gap.field === 'order'))
  assert.equal(run([], { coverage: partial }).root.next[0].action, 'verify')
})

test('retains completed writes and queued or unfinished attempts across failure and cancellation', () => {
  for (const [end, outcome] of [['threw', 'failed'], ['abort', 'cancelled'], ['timeout', 'failed']]) {
    const receipt = run([saved,
      attempt('edit', 2, { bodyInvoked: true }),
      attempt('write', 3, { error: { kind: 'queue_dropped', reason: 'cancelled' } }),
    ], {
      root: { ...root, outcome },
      program: [runtime('executing'), runtime(end)],
      coverage: { ...coverage, collection: 'interrupted' },
    })
    assert.equal(receipt.root.script, outcome)
    assert.equal(receipt.root.audit.lastStage, 'executing')
    assert.equal(receipt.root.failure.phase, 'program')
    assert.equal(receipt.root.audit.causeRef, undefined)
    assert.deepEqual(receipt.calls.map(call => call.state), ['succeeded', 'started', 'not_started'])
    assert.deepEqual(receipt.calls.map(call => call.effects.status), ['applied', 'unknown', 'none'])
    assert.equal(receipt.calls[1].next.action, 'verify')
    assert.ok(!receipt.root.next.some(step => step.scope.subCallId === 'call-1'))
    if (end === 'abort') {
      assert.equal(receipt.root.next[0].action, 'stop')
    }
    if (end === 'timeout') {
      assert.equal(receipt.root.failure.reason, 'timeout')
    }
  }
})

test('separates a result policy failure from script and operation success and retains explicit causality', () => {
  const causeRef = { parentCallId: 'run', subCallId: saved.subCallId }
  const receipt = run([{
    ...saved, outcome: 'failed', error: { kind: 'result_error', reason: 'invalid_output' },
  }], {
    root: { ...root, outcome: 'failed', environment: 'preserved', outputTruncated: true, causeRef },
    program: [runtime('returned'), runtime('collect_error')],
  })
  assert.equal(receipt.root.script, 'completed')
  assert.equal(receipt.root.failure.phase, 'collect')
  assert.deepEqual(receipt.root.audit.causeRef, causeRef)
  assert.equal(receipt.calls[0].failure.phase, 'result')
  assert.equal(receipt.calls[0].effects.status, 'applied')
  assert.equal(receipt.calls[0].next.action, 'verify')
  assert.equal(receipt.root.audit.outputTruncated, true)
})

test('patch effects retain confirmed changes on failed moves but only count completed operations', () => {
  const preflight = attempt('apply_patch', 1, {
    outcome: 'failed', error: { kind: 'execute_error', reason: 'invalid_input' }, unchanged: true,
  })
  const commit = success('apply_patch', 2, {
    phase: 'commit', cancelled: false, affectedPaths: ['new', 'dst', 'unused'],
    operations: [
      { index: 0, kind: 'add', path: 'new', status: 'completed' },
      { index: 1, kind: 'move', path: 'src', destination: 'dst', status: 'failed',
        changes: [{ path: 'dst', before: null, after: 'private' }] },
      { index: 2, kind: 'delete', path: 'unused', status: 'skipped' },
    ],
  })
  const { calls } = run([preflight, commit])
  assert.equal(calls[0].targetStarted, 'yes')
  assert.equal(calls[0].effects.status, 'none')
  assert.equal(calls[0].next.action, 'inspect_result')
  assert.equal(calls[1].state, 'succeeded')
  const { effects } = calls[1]
  assert.equal(effects.status, 'partial')
  assert.deepEqual(effects.completedOperations, [0])
  assert.deepEqual(effects.operations[1].changes, [{ path: 'dst' }])
  assert.deepEqual(effects.verifyPaths, ['src', 'dst'])
  assert.equal(calls[1].next.action, 'verify')
  const cancelled = run([{ ...commit, result: { ...commit.result, cancelled: true } }])
  assert.equal(cancelled.calls[0].next.action, 'stop')
  assert.deepEqual(cancelled.calls[0].effects.completedOperations, [0])
})

test('a foreground nonzero exit only asks to inspect that command, never to repeat the write', () => {
  const bash = success('bash', 2, { ...foreground, exitCode: 7 })
  const receipt = run([saved, { ...bash, arguments: { command: 'raw command' } }])
  const [write, command] = receipt.calls
  assert.equal(receipt.root.script, 'completed')
  assert.equal(write.effects.status, 'applied')
  assert.equal(command.state, 'succeeded')
  assert.equal(command.effects.status, 'unknown')
  assert.equal(command.command.status, 'exited')
  assert.equal(command.command.processStarted, 'yes')
  assert.equal(command.command.exitCode, 7)
  assert.deepEqual(command.command.stderr, { truncated: true, spillPath: '/spill' })
  assert.deepEqual(receipt.root.next, [{ action: 'inspect_result', scope: command.ref, reason: 'nonzero_exit' }])
  assert.doesNotMatch(JSON.stringify(receipt), /raw command|file contents|stdout body|stderr body|taskDone/)
})

test('distinguishes null exits, preparation timeout and interrupted processes, even with an exit code', () => {
  for (const [fields, status, started] of [
    [{ exitCode: null }, 'unknown', 'unknown'],
    [{ timedOut: true, exitCode: null }, 'timed_out', 'unknown'],
    [{ timedOut: true, exitCode: 1, aborted: true }, 'timed_out', 'yes'],
    [{ stopped: 'external', exitCode: 1 }, 'interrupted', 'yes'],
    [{ signal: 'SIGTERM', exitCode: null }, 'interrupted', 'yes'],
    [{ aborted: true, exitCode: null }, 'interrupted', 'unknown'],
  ]) {
    const [call] = run([success('bash', 1, { ...foreground, ...fields })]).calls
    assert.equal(call.command.status, status)
    assert.equal(call.command.processStarted, started)
    assert.equal(call.state, 'succeeded')
    assert.equal(call.next.action, 'verify')
  }
})

test('separates spawn failures from sandbox denial during execution and runner failures', () => {
  const sandbox = { mode: 'read-only', denied: true, enforcement: 'os' }
  const { calls } = run([
    attempt('bash', 1, { outcome: 'failed', error: { kind: 'spawn_failed', reason: 'spawn' } }),
    { ...success('bash', 2, { ...foreground, exitCode: 1, sandbox }), processStarted: true },
    success('bash', 3, { ...foreground, sandbox: { ...sandbox, denied: false, runnerFailed: true } }),
    attempt('bash', 4, { outcome: 'failed', error: { kind: 'execute_error', reason: 'permission_denied' } }),
  ])
  assert.equal(calls[0].state, 'failed')
  assert.equal(calls[0].command.processStarted, 'no')
  assert.equal(calls[0].command.status, 'not_started')
  assert.equal(calls[0].next.action, 'inspect_result')
  assert.deepEqual(calls[1].command.sandbox, sandbox)
  assert.equal(calls[1].command.processStarted, 'yes')
  assert.equal(calls[1].command.exitCode, 1)
  assert.equal(calls[1].next.action, 'stop')
  assert.equal(calls[2].command.processStarted, 'unknown')
  assert.equal(calls[2].next.action, 'inspect_result')
  assert.equal(calls[3].targetStarted, 'yes')
  assert.equal(calls[3].command.processStarted, 'unknown')
  assert.equal(calls[3].next.action, 'stop')
})

test('background and promoted jobs stay pending during cancellation, terminal observations are independent', () => {
  const jobId = 'job'
  for (const kind of ['background', 'promoted']) {
    const start = success('bash', 1, { kind, jobId, timeoutMs: 50, output: 'private', outputRef: 'log' })
    const stop = success('job_kill', 2, { outcome: 'cancellation-requested', job: { id: jobId, status: 'stopping' } })
    const receipt = run([start, stop])
    const [bash, kill] = receipt.calls
    assert.equal(bash.command.status, 'pending')
    assert.equal(bash.command.processStarted, 'unknown')
    assert.equal(bash.job.origin, kind)
    if (kind === 'promoted') {
      assert.equal(bash.job.timeoutMs, 50)
      assert.equal(bash.job.outputRef, 'log')
    }
    assert.equal(kill.job.status, 'stopping')
    assert.deepEqual(receipt.root.next, [{ action: 'follow_job', scope: { jobId }, reason: 'stopping' }])
    for (const status of ['running', 'completed', 'failed', 'killed']) {
      const output = success('job_output', 3, { job: { id: jobId, status }, text: 'private' })
      const update = run([start, output])
      assert.equal(update.root.next.some(step => step.action === 'follow_job'), status === 'running')
      assert.equal(update.calls[1].job.exitCode, undefined)
      assert.doesNotMatch(JSON.stringify(update), /private/)
    }
    assert.equal(receipt.root.next[0].action, 'follow_job')
  }
})

test('only pure transport failures with proof of non-entry and valid permission permit local retry', () => {
  const failure = { outcome: 'failed', error: { kind: 'transport', reason: 'disconnect' } }
  const { calls } = run([
    attempt('edit', 1, { ...failure, bodyInvoked: false, permissionValid: true }),
    attempt('edit', 2, { ...failure, permissionValid: true }),
    attempt('edit', 3, { ...failure, bodyInvoked: true, permissionValid: true }),
    attempt('edit', 4, { ...failure, bodyInvoked: false }),
    attempt('edit', 5, { bodyInvoked: false, error: { kind: 'prepare_rejected', reason: 'permission_denied' } }),
  ])
  assert.equal(calls[0].effects.status, 'none')
  assert.equal(calls[0].next.action, 'retry_local')
  assert.deepEqual(calls[0].next.scope, calls[0].ref)
  assert.equal(calls[1].next.action, 'verify')
  assert.equal(calls[2].next.action, 'verify')
  assert.equal(calls[3].next.action, 'verify')
  assert.equal(calls[4].next.action, 'stop')
})

test('conflicting start, permission and operation facts cannot authorize transport replay', () => {
  const disconnected = {
    outcome: 'failed', bodyInvoked: false, permissionValid: true,
    error: { kind: 'transport', reason: 'disconnect' },
  }
  const write = { ...saved, ...disconnected }
  const receipt = run([write,
    attempt('read', 2, disconnected),
    { ...ref, source: 'policy', subCallId: 'call-2', permissionValid: false },
    attempt('bash', 3, { ...disconnected, processStarted: true }),
  ], { root: { ...root, outcome: 'failed' }, program: [runtime('compile_error')] })
  assert.equal(receipt.root.script, 'unknown')
  assert.equal(receipt.calls[0].effects.status, 'unknown')
  assert.equal(receipt.calls[0].effects.operations[0].path, 'notes.md')
  assert.ok(receipt.calls.every(call => call.next.action === 'verify'))
  assert.ok(receipt.root.next.every(step => step.action === 'verify'))
  assert.ok(receipt.gaps.some(gap => gap.kind === 'conflict' && gap.field === 'permissionValid'))
})

test('a shared host ID cannot attach one outcome to two registrations', () => {
  const left = attempt('read', 1, { subCallId: 'same', attemptId: 'a' })
  const right = attempt('read', 2, { subCallId: 'same', attemptId: 'b' })
  const orphan = { ...ref, source: 'final', subCallId: 'same', outcome: 'succeeded' }
  const { root: summary, calls, gaps } = run([left, right, orphan, orphan])
  assert.deepEqual(calls.map(call => call.ref.attemptId), ['a', 'b'])
  assert.deepEqual(calls.map(call => call.toolOutcome), ['unknown', 'unknown'])
  assert.equal(gaps.filter(gap => gap.kind === 'unlinked').length, 1)
  assert.equal(summary.callsComplete, false)
})

test('terminal Job facts supersede pending ones; conflicting terminals require verification by ID', () => {
  const jobId = 'j1'
  const output = (order, status) => success('job_output', order, { job: { id: jobId, status } })
  const finished = output(1, 'completed')
  const pending = output(2, 'running')
  assert.equal(run([finished, pending]).root.next[0].action, 'continue')
  const { root: summary, gaps } = run([output(3, 'failed'), pending, finished])
  assert.deepEqual(summary.next, [{ action: 'verify', scope: { jobId }, reason: 'job.status' }])
  assert.ok(gaps.some(gap => gap.field === 'job.status' && gap.kind === 'conflict'))
})

test('keeps independent follow-ups on root cancellation without mutating previous receipts', () => {
  const start = success('bash', 2, { kind: 'background', jobId: 'active' })
  const before = run([saved, start], {
    root: { ...root, outcome: 'cancelled' },
    program: [runtime('program-parsed'), { ...runtime('abort'), reason: 'user_cancelled' }],
  })
  const after = run([success('job_output', 1, { job: { id: 'active', status: 'completed' } })])
  assert.deepEqual(before.root.next.map(step => step.action), ['stop', 'follow_job'])
  assert.equal(after.root.next[0].action, 'continue')
  assert.equal(before.calls[0].effects.status, 'applied')
  assert.equal(before.calls[1].command.status, 'pending')
})
