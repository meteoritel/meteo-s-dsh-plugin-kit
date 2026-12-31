import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import {
  GREP_REGEX_PRELUDE,
  canWrapProgram,
  withGrepRegexRuntime,
  wrapProgramForGrepRegex,
} from '../../components/tools/ptc-program.js'

class FakeToolCallError extends Error {
  constructor(toolName, message) {
    super(message)
    this.name = 'ToolCallError'
    this.toolName = toolName
  }
}

async function runInSandbox(code, { withGrep = true } = {}) {
  const received = []
  const emitted = []
  const rawTools = Object.create(null)
  if (withGrep) {
    Object.defineProperty(rawTools, 'grep', {
      enumerable: true,
      value: async args => {
        received.push(args)
        return { matches: [] }
      },
    })
  }
  Object.defineProperty(rawTools, 'read', {
    enumerable: true,
    value: async args => ({ ok: true, args }),
  })

  const sandbox = Object.create(null)
  const context = vm.createContext(sandbox)
  Object.defineProperty(sandbox, 'tools', { configurable: true, enumerable: true, value: rawTools })
  Object.defineProperty(sandbox, 'ToolCallError', { configurable: true, enumerable: true, value: FakeToolCallError })
  Object.defineProperty(sandbox, 'emit', { configurable: true, enumerable: true, value: value => emitted.push(value) })

  const wrapped = wrapProgramForGrepRegex(code)
  assert.ok(wrapped.startsWith(GREP_REGEX_PRELUDE), 'test program must pass canWrapProgram')
  const fn = new vm.Script(`(async () => {\n${wrapped}\n})`, { lineOffset: -1 }).runInContext(context)
  await fn()
  return {
    received,
    emitted: emitted.map(item => JSON.parse(JSON.stringify(item))),
    context,
  }
}

test('GREP_REGEX_PRELUDE stays single-line without reserved scoped-repl prefix', () => {
  assert.equal(GREP_REGEX_PRELUDE.includes('\n'), false)
  assert.equal(GREP_REGEX_PRELUDE.includes('\r'), false)
  assert.equal(GREP_REGEX_PRELUDE.includes('__$binding_'), false)
})

test('canWrapProgram skips malformed syntax, top-level return, static import, hashbang, and reserved names', () => {
  assert.equal(canWrapProgram('const x: number = 1\nawait tools.grep({ pattern: /foo/ })'), true)
  assert.equal(canWrapProgram('// leading comment\nawait tools.grep({ pattern: /foo/ })'), true)
  assert.equal(canWrapProgram('const a = [1, 2;'), false)
  assert.equal(canWrapProgram('return 1'), false)
  assert.equal(canWrapProgram('import fs from "node:fs"'), false)
  assert.equal(canWrapProgram('#!/usr/bin/env node\nconsole.log(1)'), false)
  assert.equal(canWrapProgram('const __$binding_x = 1'), false)
  assert.equal(wrapProgramForGrepRegex('const a = [1, 2;'), 'const a = [1, 2;')
})

test('prelude adapts single RegExp, RegExp arrays, mixed arrays, helpers, and destructuring', async () => {
  const { received } = await runInSandbox([
    'const re = /\\breset_table\\(/i',
    'const search = p => tools.grep({ pattern: p, path: "src" })',
    'const { grep } = tools',
    'await grep({ pattern: /src\\/foo/gu })',
    'await search(re)',
    'await tools.grep({ pattern: [/\\bfoo\\(/i, /\\bbar\\(/, String.raw`\\bbaz\\(`] })',
    'await tools.grep({ literal: ".copy(" })',
  ].join('\n'))

  assert.deepEqual(JSON.parse(JSON.stringify(received)), [
    { pattern: String.raw`src\/foo` },
    { pattern: String.raw`(?i:\breset_table\()`, path: 'src' },
    { pattern: [String.raw`(?i:\bfoo\()`, String.raw`\bbar\(`, String.raw`\bbaz\(`] },
    { literal: '.copy(' },
  ])
})

test('prelude rejects unsupported flags, empty regex, and RegExp in literal with ToolCallError', async () => {
  const cases = [
    ['tools.grep({ pattern: /foo/s })', /dotAll|line-by-line/],
    ['tools.grep({ pattern: /foo/y })', /\/y/],
    ['tools.grep({ pattern: [/ok/, /bad/v] })', /\/v/],
    ['tools.grep({ pattern: new RegExp("") })', /non-empty/],
    ['tools.grep({ literal: /foo/ })', /literal accepts exact text/],
    ['tools.grep({ literal: ["ok", /foo/] })', /literal accepts exact text/],
  ]
  for (const [call, expected] of cases) {
    const { emitted } = await runInSandbox([
      `try { await ${call}; emit(null) }`,
      'catch (error) { emit({ name: error.name, toolName: error.toolName, message: error.message }) }',
    ].join('\n'))
    const result = emitted[0]
    assert.equal(result.name, 'ToolCallError', call)
    assert.equal(result.toolName, 'grep', call)
    assert.match(result.message, expected, call)
  }
})

test('prelude leaves non-regex calls untouched and skips wrapping when grep is absent', async () => {
  const { received } = await runInSandbox([
    'const arg = Object.freeze({ pattern: "plain", path: undefined })',
    'await tools.grep(arg)',
  ].join('\n'))
  assert.equal(Object.hasOwn(received[0], 'path'), true)
  assert.equal(received[0].path, undefined)

  const { emitted } = await runInSandbox('emit(await tools.read({ file_path: "README.md" }))', { withGrep: false })
  assert.deepEqual(emitted[0], { ok: true, args: { file_path: 'README.md' } })
})

test('withGrepRegexRuntime wraps only when tools.grep is bound and preserves original symbol', () => {
  const originalSymbol = Symbol('original')
  const seen = []
  const base = {
    language: 'typescript',
    programFormat: 'scoped-repl',
    resolve(request) {
      seen.push(request)
      return request
    },
    release(owner) {
      return owner
    },
  }
  const wrapped = withGrepRegexRuntime(base, { originalSymbol })
  assert.equal(wrapped[originalSymbol], base)
  assert.equal(wrapped.language, 'typescript')
  assert.equal(wrapped.release('owner'), 'owner')

  wrapped.resolve({ program: 'await tools.grep({ pattern: /a/ })', bindings: [{ global: 'tools', functions: { grep() {} } }] })
  assert.ok(seen[0].program.startsWith(GREP_REGEX_PRELUDE))

  wrapped.resolve({ program: 'await tools.read({})', bindings: [{ global: 'tools', functions: { read() {} } }] })
  assert.equal(seen[1].program, 'await tools.read({})')

  wrapped.resolve({ program: 'const broken = [;', bindings: [{ global: 'tools', functions: { grep() {} } }] })
  assert.equal(seen[2].program, 'const broken = [;')
})
