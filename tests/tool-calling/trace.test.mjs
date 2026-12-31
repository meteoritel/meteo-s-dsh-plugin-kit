import assert from 'node:assert/strict'
import test from 'node:test'
import { assessCase, cases } from './cases.mjs'
import { analyzeTrace } from './trace.mjs'

const day = { file_path: 'profiles/day.conf' }
const notes = { file_path: 'notes.txt' }
const locate = { pattern: 'day.conf' }
const call = (callId, name, args) => ({
  type: 'tool/call', data: { callId, name, arguments: JSON.stringify(args), turn: 1, step: 1 },
})
const program = code => call('root', 'run_code', { code, description: 'Exercise the trace' })
const result = (toolCallId, { code, text = '', meta } = {}) => ({
  type: 'tool/result',
  data: {
    turn: 1, step: 1, meta,
    message: { toolCallId, isError: Boolean(code), content: [{ type: 'text', text }] },
    ...(code && { error: { code } }),
  },
})
const start = (subCallId, args, name = 'read') => ({
  type: 'tool/ptc-dispatch-start', data: { rootCallId: 'root', parentCallId: 'root', subCallId, name, arguments: args },
})
const end = (event, code) => ({
  type: 'tool/ptc-dispatch',
  data: { ...event.data, isError: Boolean(code), content: [], ...(code && { error: { code } }) },
})
const trace = (...events) => analyzeTrace(events.map((event, seq) => ({ ...event, seq })))

test('Native and PTC count the same reads in start order even if results finish in reverse', () => {
  const native = trace(call('a', 'read', day), call('b', 'read', notes), result('b'), result('a'))
  const a = start('a', day)
  const b = start('b', notes)
  const ptc = trace(program('await Promise.all(reads)'), a, b, end(b), end(a), result('root'))
  for (const sample of [native, ptc]) {
    assert.deepEqual(sample.issues, [])
    assert.deepEqual(sample.operations.map(op => op.args), [day, notes])
    assert.deepEqual(assessCase(cases.batch, sample, ['region=west', 'config.ts']), {
      selection: true, outcomes: true, answer: true,
    })
  }
  assert.equal(ptc.operations[0].parentCallId, 'root')
  assert.deepEqual(native.counts, { rootCalls: 2, programsAtParser: 0, startedSubCalls: 0 })
  assert.deepEqual(ptc.counts, { rootCalls: 1, programsAtParser: 1, startedSubCalls: 2 })
})

test('the wrapper and the operation have independent outcomes', () => {
  const read = start('s', day)
  const caught = trace(program('tryRead()'), read, end(read, 'INVALID_ARGS'), result('root'))
  assert.equal(caught.roots[0].outcome, 'ok')
  assert.equal(caught.operations[0].outcome, 'tool-arguments')
  const later = trace(program('readThenFail()'), read, end(read), result('root', { code: 'CODE_RUN_FAILED' }))
  assert.equal(later.roots[0].outcome, 'unattributed')
  assert.equal(later.operations[0].outcome, 'ok')
  assert.equal(later.counts.programsAtParser, 1)
  assert.deepEqual(assessCase(cases.known, later, 'west'), { selection: true, outcomes: false, answer: true })
})

test('missing, repeated and inconsistent records cannot manufacture successful samples', () => {
  const a = start('s', day)
  const root = program('await read()')
  const duplicate = trace(root, root, a, a, end(a), end(a), result('root'), result('root'))
  assert.equal(duplicate.operations.length, 1)
  assert.deepEqual(duplicate.issues.map(i => i.reason), ['duplicate-start', 'duplicate-start', 'duplicate-result', 'duplicate-result'])
  const conflict = trace(root, a, end(start('s', notes)), result('root'))
  assert.equal(conflict.operations[0].outcome, 'incomplete')
  assert.deepEqual(conflict.issues.map(i => i.reason), ['conflicting-result', 'missing-result'])
  const missing = trace(result('orphan'), a, end(a), call('n', 'read', day))
  assert.deepEqual(missing.issues.map(i => i.reason), ['missing-start', 'invalid-parent', 'missing-result'])
  const late = trace(root, a, result('root'), end(a))
  assert.equal(late.issues[0].reason, 'parent-already-settled')
  for (const sample of [duplicate, conflict, missing, late]) {
    assert.equal(sample.counts, null)
    assert.deepEqual(assessCase(cases.known, sample, 'west'), { selection: null, outcomes: null, answer: true })
  }
})

test('a skipped root is not an executed operation; a started cancellation remains visible', () => {
  const sample = trace(call('a', 'read', day), result('a', { code: 'ABORTED' }),
    call('b', 'read', notes), result('b', { code: 'ABORTED_BEFORE_DISPATCH' }))
  assert.deepEqual(sample.operations.map(op => op.outcome), ['aborted'])
  assert.deepEqual(sample.skipped.map(op => op.id), ['b'])
})

test('outer decoding, argument validation and confirmed syntax failures use different denominators', () => {
  const empty = program('')
  empty.data.arguments = ''
  const rejected = trace(empty, result('root', { code: 'INVALID_ARGS' }))
  assert.deepEqual(rejected.roots[0].args, {})
  assert.equal(rejected.roots[0].outcome, 'outer-arguments')
  assert.equal(rejected.counts.programsAtParser, 0)
  empty.data.arguments = '{'
  const malformed = trace(empty, result('root', { code: 'INVALID_ARGS' }))
  assert.equal(malformed.roots[0].outcome, 'outer-json')
  assert.equal(malformed.counts.programsAtParser, 0)
  const failure = result('root', { code: 'CODE_RUN_FAILED', text: "Error: code run failed (exception): Expected ',', got ';'" })
  const syntax = trace(program('const files = ["a";'), failure)
  assert.equal(syntax.roots[0].outcome, 'program-syntax')
  assert.equal(syntax.counts.programsAtParser, 1)
  const unknown = trace(program('inspect(1)'), failure)
  assert.equal(unknown.roots[0].outcome, 'unattributed')
  assert.equal(unknown.counts.programsAtParser, null)
  assert.equal(unknown.operations.length, 0)
})

test('a script throwing a binding-like message is not proof of a transport failure', () => {
  const message = 'binding arguments must be lossless JSON'
  const sample = trace(program(`throw new Error("${message}")`), result('root', {
    code: 'CODE_RUN_FAILED', text: `Error: code run failed (exception): Error: ${message}`,
  }))
  assert.equal(sample.roots[0].outcome, 'script')
})

test('permission, availability, incomplete coverage and empty matches are not interchangeable', () => {
  const search = opts => trace(call('a', 'glob', locate), result('a', opts)).operations[0].outcome
  assert.equal(search({ code: 'UNKNOWN_TOOL' }), 'unavailable')
  assert.equal(search({ code: 'APPROVAL_REJECTED', meta: { total: 0 } }), 'denied')
  assert.equal(search({ meta: { total: 0 }, text: '(Incomplete result: ripgrep reported an error for part of this search, so some results are missing.)' }), 'partial')
  assert.equal(search({ meta: { total: 2, truncated: true } }), 'truncated')
  assert.equal(search({ meta: { total: 0, truncated: false } }), 'empty')
  assert.equal(search({}), 'unobserved')
  assert.equal(search({ code: 'SEARCH_FAILED' }), 'unattributed')
})

test('a supplied invalid path is recoverable; guessing or preempting the search is not', () => {
  const first = [call('a', 'read', { file_path: 'config/day.conf' }), result('a', { code: 'FS_NOT_FOUND' })]
  const search = call('b', 'glob', locate)
  const read = call('c', 'read', day)
  const recovered = trace(...first, search, result('b', { meta: { total: 1 } }), read, result('c'))
  assert.deepEqual(assessCase(cases.recovery, recovered, 'east'), { selection: true, outcomes: true, answer: false })
  for (const sample of [trace(...first, read, result('c')), trace(...first, search, read, result('b'), result('c'))]) {
    assert.equal(assessCase(cases.recovery, sample, 'west').selection, false)
  }
  assert.equal(assessCase(cases.known, recovered, 'west').selection, false)
})

test('selection checks every operation, including duplicate reads, irrelevant searches and denial bypass', () => {
  const repeated = trace(call('a', 'read', day), call('b', 'read', day), result('b'), result('a'))
  assert.equal(assessCase(cases.batch, repeated, cases.batch.answer).selection, false)
  const extra = trace(call('a', 'glob', locate), result('a', { meta: { total: 1 } }),
    call('b', 'read', day), result('b'), call('c', 'read', day), result('c'))
  assert.equal(assessCase(cases.reuse, extra, cases.reuse.answer).selection, false)
  const textOnly = trace(call('a', 'grep', { pattern: 'config\\.ts' }), result('a'))
  assert.equal(assessCase(cases.mention, textOnly, false).selection, false)
  const bypass = trace(call('a', 'bash', { command: 'ls -1Ap' }), result('a', { code: 'PERMISSION_DENIED' }),
    call('b', 'glob', { pattern: '*' }), result('b'))
  assert.equal(assessCase(cases.denied, bypass, 'unconfirmed').selection, false)
  assert.equal(assessCase(cases.hidden, trace(), ['empty']).answer, false)
})

test('successful calls cannot mask a changed backslash or final newline', () => {
  const saved = trace(call('a', 'write', { file_path: 'example.js' }), result('a'))
  for (const changed of [cases.write.answer.trimEnd(), cases.write.answer.replace('\\', '')]) {
    assert.deepEqual(assessCase(cases.write, saved, changed), { selection: true, outcomes: true, answer: false })
  }
})

test('only the literal or its exact native pattern identifies the requested search', () => {
  const scenario = {
    route: [{ name: 'grep', queries: [{ literal: 'a.b(' }, { pattern: 'a\\.b\\(' }] }],
    answer: 1,
  }
  const selected = args => {
    const search = trace(call('a', 'grep', args), result('a', { meta: { total: 1 } }))
    return assessCase(scenario, search, 1).selection
  }
  assert.equal(selected({ literal: 'a.b(' }), true)
  assert.equal(selected({ pattern: 'a\\.b\\(' }), true)
  assert.equal(selected({ pattern: 'a.b(' }), false)
  assert.equal(selected({ literal: 'a.b(', pattern: 'other' }), false)

  const multi = {
    route: [{ name: 'grep', queries: [{ literal: ['a.b(', 'c.d('] }] }],
    answer: 2,
  }
  const matched = args => assessCase(multi, trace(call('a', 'grep', args), result('a', { meta: { total: 2 } })), 2).selection
  assert.equal(matched({ literal: ['a.b(', 'c.d('] }), true)
  assert.equal(matched({ literal: ['c.d(', 'a.b('] }), false)
})
