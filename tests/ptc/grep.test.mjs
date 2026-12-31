import assert from 'node:assert/strict'
import test from 'node:test'
import { withLiteralGrep } from '../../components/tools/grep.js'

const original = Object.freeze({
  name: 'grep',
  parameters: {
    type: 'object',
    properties: { pattern: { type: 'string' }, path: { type: 'string' }, include: { type: 'string' } },
    required: ['pattern'],
  },
  host: 'bound',
  timeoutMs: 30000,
  isConcurrencySafe: () => true,
  output: {},
  execute: () => assert.fail('invalid arguments must not reach the search backend'),
  presentCall: args => args,
  presentResult: (args, result) => ({ args, result }),
})
const options = { maxMatches: 50, ToolArgsError: TypeError }
const grep = withLiteralGrep(original, options)

test('grep advertises both modes and preserves the native tool contract', () => {
  assert.equal(grep.origin, original)
  assert.match(grep.description, /exactly one of literal or pattern/)
  assert.match(grep.description, /all collected hits; incomplete/)
  assert.match(grep.description, /previews up to 50 numbered matches/)
  assert.match(grep.description, /no spill file in run_code.*filter or group matches in code/)
  assert.ok(grep.parameters.properties.pattern.description.includes('String.raw`\\.(copy|clone)\\(`'))
  assert.equal(grep.parameters.properties.pattern.type, original.parameters.properties.pattern.type)
  assert.equal(original.parameters.properties.pattern.description, undefined)
  assert.deepEqual(grep.parameters.properties.literal.oneOf, [
    { type: 'string' },
    { type: 'array', items: { type: 'string' } },
  ])
  assert.equal(grep.parameters.properties.literal.type, undefined)
  assert.deepEqual(grep.parameters.required, [])
  assert.deepEqual(original.parameters.required, ['pattern'])
  assert.ok(!Object.hasOwn(original.parameters.properties, 'literal'))
  for (const key of ['path', 'include']) {
    assert.equal(grep.parameters.properties[key], original.parameters.properties[key])
  }
  for (const key of ['output', 'host', 'timeoutMs', 'isConcurrencySafe']) {
    assert.equal(grep[key], original[key])
  }
})

test('forwards one escaped literal or the unmodified pattern with search options and cancellation', async () => {
  const exec = { signal: new AbortController().signal }
  const cases = [
    [{ literal: '^$.*+?()[]{}|' }, String.raw`\^\$\.\*\+\?\(\)\[\]\{\}\|`],
    [{ literal: String.raw`C:\src\x` }, String.raw`C:\\src\\x`],
    [{ literal: ' 中文/例子 ' }, ' 中文/例子 '],
    [{ literal: '  ' }, '  '],
    [{ literal: ['.copy('] }, String.raw`\.copy\(`],
    [{ literal: ['.copy(', 'a|b', String.raw`C:\src\x`] }, String.raw`\.copy\(|a\|b|C:\\src\\x`],
    [{ literal: ['dup(', 'ok', 'dup('] }, String.raw`dup\(|ok`],
    [{ pattern: 'a.*b' }, 'a.*b'],
    [{ pattern: '(' }, '('],
    [{ pattern: '' }, ''],
  ]
  for (const [query, pattern] of cases) {
    const requests = []
    const search = withLiteralGrep({
      ...original,
      execute(args, context) { requests.push({ args, context }) },
    }, options)
    const args = Object.freeze({ ...query, path: 'src', include: '*.java' })
    await search.execute(args, exec)
    assert.deepEqual(requests.map(r => r.args), [{ pattern, path: 'src', include: '*.java' }])
    assert.equal(requests[0].context, exec)
  }
})

test('presentation preserves literal text for single and multi-term queries without regex escapes', () => {
  const args = Object.freeze({ literal: '.copy(', path: 'src' })
  const display = { pattern: '.copy(', path: 'src' }
  const result = { isError: false }
  assert.deepEqual(grep.presentCall(args), display)
  assert.deepEqual(grep.presentResult(args, result), { args: display, result })

  const singleItem = Object.freeze({ literal: ['.copy('], path: 'src' })
  assert.deepEqual(grep.presentCall(singleItem), display)

  const multi = Object.freeze({ literal: ['.copy(', 'a|b'], path: 'src' })
  const displayMulti = { pattern: '".copy(" | "a|b"', path: 'src' }
  assert.deepEqual(grep.presentCall(multi), displayMulti)
  assert.deepEqual(grep.presentResult(multi, result), { args: displayMulti, result })

  const invalid = { literal: [] }
  assert.equal(grep.presentCall(invalid), invalid)
  const regex = { pattern: 'a.*b' }
  assert.equal(grep.presentCall(regex), regex)
  assert.equal(grep.presentCall(null), null)
})

test('invalid literal requests fail before the native tool runs', async () => {
  for (const args of [null, {}, { literal: '', pattern: '' }]) {
    await assert.rejects(grep.execute(args, {}), /exactly one of literal or pattern/)
  }
  for (const literal of ['', null, [], [''], ['ok', ''], ['ok', 'a\nb'], ['ok', 'a\rb'], ['ok', 'a\0b'], [1], ['ok', null], 'a\nb', 'a\rb', 'a\0b']) {
    await assert.rejects(grep.execute({ literal }, {}), /literal must be a non-empty single-line string/)
  }
})
