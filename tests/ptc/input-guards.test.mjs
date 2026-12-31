import assert from 'node:assert/strict'
import test from 'node:test'
import {
  assertSafeCommand,
  assertSafeGrepLiteral,
  assertSafeGrepPattern,
  assertSafePath,
  compileRegExpPattern,
  enhanceGrepPatternError,
  formatControlChar,
} from '../../components/tools/input-guards.js'

class FakeToolArgsError extends Error {
  constructor(violations) {
    super(`invalid arguments: ${violations.join('; ')}`)
    this.name = 'ToolArgsError'
    this.code = 'INVALID_ARGS'
  }
}

class FakeHarnessError extends Error {
  constructor(message, code, options) {
    super(message, options)
    this.code = code
  }
}

test('formatControlChar formats named escapes and hex fallback', () => {
  assert.equal(formatControlChar(0x00), '\\0 (U+0000)')
  assert.equal(formatControlChar(0x08), '\\b (U+0008)')
  assert.equal(formatControlChar(0x09), '\\t (U+0009)')
  assert.equal(formatControlChar(0x0a), '\\n (U+000A)')
  assert.equal(formatControlChar(0x1b), 'U+001B')
})

test('assertSafePath rejects ASCII control characters and allows normal paths', () => {
  for (const ok of [undefined, null, 'src/app.ts', 'C:/work/file.ts', String.raw`C:\work\file.ts`, '目录/带空格 文件.txt']) {
    assert.doesNotThrow(() => assertSafePath(ok, 'file_path', FakeToolArgsError))
  }
  for (const bad of ['C:\test\\a.ts', 'C:\new\\a.ts', 'C:\build\\a.ts', 'a\0b', 'a\fb', 'a\rb', 'a\x1bb']) {
    assert.throws(
      () => assertSafePath(bad, 'file_path', FakeToolArgsError),
      error => error instanceof FakeToolArgsError && error.code === 'INVALID_ARGS' && /file_path/.test(error.message),
    )
  }
})

test('assertSafeCommand rejects NUL and backspace while allowing multiline scripts and tabs', () => {
  for (const ok of [undefined, 'ls -la', "python - <<'EOF'\n\tprint('ok')\nEOF", String.raw`printf '\x00\b'`]) {
    assert.doesNotThrow(() => assertSafeCommand(ok, FakeToolArgsError))
  }
  assert.throws(
    () => assertSafeCommand('python -c "x = \'\x00\'"', FakeToolArgsError),
    error => error instanceof FakeToolArgsError && /NUL/.test(error.message),
  )
  assert.throws(
    () => assertSafeCommand('rg "\bfoo"', FakeToolArgsError),
    error => error instanceof FakeToolArgsError && /backspace/.test(error.message),
  )
})

test('assertSafeGrepPattern rejects backspace, NUL, VT, FF while preserving tabs', () => {
  for (const ok of [undefined, String.raw`\breset_table\(`, 'a\tb', String.raw`\x08`]) {
    assert.doesNotThrow(() => assertSafeGrepPattern(ok, FakeToolArgsError))
  }
  assert.throws(
    () => assertSafeGrepPattern('\breset_table', FakeToolArgsError),
    error => error instanceof FakeToolArgsError && /backspace/.test(error.message),
  )
  for (const bad of ['a\0b', 'a\vb', 'a\fb']) {
    assert.throws(
      () => assertSafeGrepPattern(bad, FakeToolArgsError),
      error => error instanceof FakeToolArgsError && error.code === 'INVALID_ARGS',
    )
  }
})

test('assertSafeGrepLiteral rejects backspace, VT, and FF with targeted diagnostics', () => {
  assert.doesNotThrow(() => assertSafeGrepLiteral('.copy(', FakeToolArgsError))
  assert.doesNotThrow(() => assertSafeGrepLiteral('a\tb', FakeToolArgsError))
  assert.throws(
    () => assertSafeGrepLiteral('\bword', FakeToolArgsError),
    error => error instanceof FakeToolArgsError && /backspace/.test(error.message),
  )
  for (const bad of ['a\vb', 'a\fb']) {
    assert.throws(() => assertSafeGrepLiteral(bad, FakeToolArgsError), FakeToolArgsError)
  }
})

test('enhanceGrepPatternError enriches likely JS-escape syntax errors while preserving metadata', () => {
  const original = new FakeHarnessError('grep pattern rejected by ripgrep: regex parse error: unclosed group', 'SEARCH_INVALID_PATTERN')
  original.name = 'SearchError'
  const enhanced = enhanceGrepPatternError(original, { HarnessError: FakeHarnessError })
  assert.notEqual(enhanced, original)
  assert.ok(enhanced instanceof FakeHarnessError)
  assert.equal(enhanced.name, 'SearchError')
  assert.equal(enhanced.code, 'SEARCH_INVALID_PATTERN')
  assert.equal(enhanced.cause, original)
  assert.match(enhanced.message, /unclosed group/)
  assert.match(enhanced.message, /JS regex literal/)

  const unrelated = new FakeHarnessError('grep pattern rejected by ripgrep: look-around is not supported', 'SEARCH_INVALID_PATTERN')
  assert.equal(enhanceGrepPatternError(unrelated, { HarnessError: FakeHarnessError }), unrelated)

  const otherCode = new FakeHarnessError('unclosed group', 'SEARCH_FAILED')
  assert.equal(enhanceGrepPatternError(otherCode, { HarnessError: FakeHarnessError }), otherCode)
})

test('compileRegExpPattern handles flags, slashes, and empty patterns', () => {
  assert.equal(compileRegExpPattern(String.raw`\breset_table\(`, ''), String.raw`\breset_table\(`)
  assert.equal(compileRegExpPattern(String.raw`src\/foo`, 'gmu'), String.raw`src\/foo`)
  assert.equal(compileRegExpPattern(String.raw`\bfoo\(`, 'gi'), String.raw`(?i:\bfoo\()`)
  for (const empty of ['', '(?:)']) {
    assert.throws(() => compileRegExpPattern(empty, ''), /non-empty/)
  }
  assert.throws(() => compileRegExpPattern('foo', 's'), /dotAll|line-by-line/)
  for (const flag of ['y', 'v', 'd']) {
    assert.throws(() => compileRegExpPattern('foo', flag), new RegExp(`/${flag}`))
  }
})
