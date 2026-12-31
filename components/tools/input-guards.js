const PATH_CONTROL = /[\x00-\x1f]/
const COMMAND_CONTROL = /[\x00\x08]/
const GREP_PATTERN_CONTROL = /[\x00\x08\x0b\x0c]/
const GREP_LITERAL_CONTROL = /[\x08\x0b\x0c]/
const JS_ESCAPE_REGEX_ERROR = /unclosed group|unclosed character class|unclosed counted repetition|unopened group|repetition operator missing expression/i

const CONTROL_LABELS = new Map([
  [0x00, '\\0 (U+0000)'],
  [0x08, '\\b (U+0008)'],
  [0x09, '\\t (U+0009)'],
  [0x0a, '\\n (U+000A)'],
  [0x0b, '\\v (U+000B)'],
  [0x0c, '\\f (U+000C)'],
  [0x0d, '\\r (U+000D)'],
])

export function formatControlChar(code) {
  return CONTROL_LABELS.get(code) ?? `U+${code.toString(16).toUpperCase().padStart(4, '0')}`
}

export function findControlChar(text, pattern) {
  if (typeof text !== 'string') return undefined
  const match = pattern.exec(text)
  return match ? match[0].charCodeAt(0) : undefined
}

export function assertSafePath(value, fieldName, ToolArgsError) {
  const code = findControlChar(value, PATH_CONTROL)
  if (code === undefined) return
  throw new ToolArgsError([
    `${fieldName} contains control character ${formatControlChar(code)}, likely from a backslash escape in an ordinary JS string`
      + ' (such as Windows "\\t", "\\n", or "\\b"). Use forward slashes like "C:/path/file" or String.raw`...`.',
  ])
}

export function assertSafeCommand(command, ToolArgsError) {
  const code = findControlChar(command, COMMAND_CONTROL)
  if (code === undefined) return
  if (code === 0x00) {
    throw new ToolArgsError([
      'command contains NUL (\\0, U+0000), likely evaluated from "\\x00" or "\\0" in an ordinary JS string.'
        + " Preserve backslashes with String.raw`...` or \"\\\\x00\", or move complex scripts into a single-quoted heredoc (<<'EOF') or a script file.",
    ])
  }
  throw new ToolArgsError([
    'command contains literal backspace (\\b, U+0008), likely evaluated from "\\b" in an ordinary JS string.'
      + " Preserve backslashes with String.raw`...` or \"\\\\b\" (use $'\\x08' in bash when a literal backspace byte is intended).",
  ])
}

export function assertSafeGrepPattern(pattern, ToolArgsError) {
  const code = findControlChar(pattern, GREP_PATTERN_CONTROL)
  if (code === undefined) return
  if (code === 0x08) {
    throw new ToolArgsError([
      'pattern contains literal backspace (U+0008), likely evaluated from "\\b" in an ordinary JS string.'
        + ' Pass a JS regex literal like /\\bword\\b/ or String.raw`\\bword\\b` (write "\\\\x08" to match a literal backspace byte).',
    ])
  }
  throw new ToolArgsError([
    `pattern contains control character ${formatControlChar(code)}, likely evaluated from a backslash escape in an ordinary JS string.`
      + ' Pass a JS regex literal /.../ or String.raw`...` to preserve backslashes.',
  ])
}

export function assertSafeGrepLiteral(literal, ToolArgsError) {
  const code = findControlChar(literal, GREP_LITERAL_CONTROL)
  if (code === undefined) return
  if (code === 0x08) {
    throw new ToolArgsError([
      'literal contains literal backspace (U+0008), likely evaluated from "\\b" in an ordinary JS string.'
        + ' Use pattern: /\\b.../ for word boundaries, or use forward slashes or String.raw`...` for Windows paths.',
    ])
  }
  throw new ToolArgsError([
    `literal contains control character ${formatControlChar(code)}, likely evaluated from a backslash escape in an ordinary JS string.`
      + ' Use forward slashes or String.raw`...` to preserve literal backslashes.',
  ])
}

export function enhanceGrepPatternError(error, { HarnessError } = {}) {
  if (!error || error.code !== 'SEARCH_INVALID_PATTERN' || typeof error.message !== 'string') {
    return error
  }
  if (!JS_ESCAPE_REGEX_ERROR.test(error.message) || error.message.includes('JS regex literal')) {
    return error
  }
  const message = `${error.message}\nHint: if backslashes were stripped by an ordinary JS string,`
    + ' pass literal for exact text or a JS regex literal like /reset_table\\(/ for regex.'
  if (typeof HarnessError === 'function') {
    const wrapped = new HarnessError(message, error.code, { cause: error })
    wrapped.name = error.name
    return wrapped
  }
  const wrapped = new Error(message, { cause: error })
  wrapped.name = error.name
  wrapped.code = error.code
  return wrapped
}

export function compileRegExpPattern(source, flags = '') {
  if (typeof source !== 'string' || source.length === 0 || source === '(?:)') {
    throw new Error('pattern regex must be non-empty')
  }
  let ignoreCase = false
  for (const flag of flags) {
    if (flag === 'i') ignoreCase = true
    else if (flag === 'g' || flag === 'm' || flag === 'u') continue
    else if (flag === 's') {
      throw new Error('pattern regex flag /s (dotAll) is unsupported because grep searches line-by-line')
    } else {
      throw new Error(`pattern regex flag /${flag} is unsupported by grep; use /i, /m, /g, or /u`)
    }
  }
  return ignoreCase ? `(?i:${source})` : source
}
