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
  execute: async (args, exec) => ({ args, exec }),
  presentCall: args => args,
  presentResult: (args, result) => ({ args, result }),
})
const grep = withLiteralGrep(original, { maxMatches: 50, ToolArgsError: TypeError })

test('grep advertises both modes and preserves the native tool contract', () => {
  assert.equal(grep.origin, original)
  assert.match(grep.description, /exactly one of literal or pattern/)
  assert.match(grep.description, /50/)
  assert.equal(grep.parameters.properties.literal.type, 'string')
  assert.deepEqual(grep.parameters.required, [])
  assert.deepEqual(original.parameters.required, ['pattern'])
  assert.ok(!Object.hasOwn(original.parameters.properties, 'literal'))
  for (const key of ['pattern', 'path', 'include']) {
    assert.equal(grep.parameters.properties[key], original.parameters.properties[key])
  }
  for (const key of ['output', 'host', 'timeoutMs', 'isConcurrencySafe']) {
    assert.equal(grep[key], original[key])
  }
})

test('literal quotes ripgrep metacharacters exactly once without changing options or execution identity', async () => {
  const exec = { signal: new AbortController().signal }
  const cases = [
    ['nativeFull(', String.raw`nativeFull\(`],
    ['.withIdentity(', String.raw`\.withIdentity\(`],
    ['.copy(', String.raw`\.copy\(`],
    ['LootCodecCanonicalizer.component(', String.raw`LootCodecCanonicalizer\.component\(`],
    ['a|b', String.raw`a\|b`],
    [String.raw`C:\src\x`, String.raw`C:\\src\\x`],
    ['^$.*+?()[]{}|', String.raw`\^\$\.\*\+\?\(\)\[\]\{\}\|`],
    ['--help', '--help'], ['  ', '  '], [' 中文/例子 ', ' 中文/例子 '],
  ]
  for (const [literal, pattern] of cases) {
    const args = Object.freeze({ literal, path: 'src', include: '*.java' })
    const forwarded = await grep.execute(args, exec)
    assert.deepEqual(forwarded.args, { pattern, path: 'src', include: '*.java' })
    assert.equal(forwarded.exec, exec)
  }
})

test('presentation preserves the literal text instead of displaying regex escapes', () => {
  const args = Object.freeze({ literal: '.copy(', path: 'src' })
  const display = { pattern: '.copy(', path: 'src' }
  const result = { isError: false }
  assert.deepEqual(grep.presentCall(args), display)
  assert.deepEqual(grep.presentResult(args, result), { args: display, result })
  assert.equal(grep.presentCall(null), null)
})

test('pattern delegates unmodified, including invalid regexes and empty strings', async () => {
  for (const pattern of [String.raw`\.copy\(|new Choice\(`, 'a.*b', '(', '']) {
    const args = Object.freeze({ pattern, path: 'src' })
    assert.equal((await grep.execute(args, {})).args, args)
    assert.equal(grep.presentCall(args), args)
  }
})

test('invalid literal requests fail before the native tool runs', async () => {
  for (const args of [null, {}, { literal: 'a', pattern: 'b' }, { literal: '', pattern: '' }]) {
    await assert.rejects(grep.execute(args, {}), /exactly one of literal or pattern/)
  }
  for (const literal of ['', null, false, 42, ['text'], 'a\nb', 'a\rb', 'a\0b']) {
    await assert.rejects(grep.execute({ literal }, {}), /literal must be a non-empty single-line string/)
  }
})
