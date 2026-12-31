import {
  assertSafeGrepLiteral,
  assertSafeGrepPattern,
  assertSafePath,
  enhanceGrepPatternError,
} from './input-guards.js'

const INVALID_LITERAL_MESSAGE = 'literal must be a non-empty single-line string or non-empty array of them without NUL'
const INVALID_PATTERN_MESSAGE = 'pattern must be a non-empty regex string or non-empty array of regex strings'

function isValidLiteral(value) {
  return typeof value === 'string' && value.length > 0 && !/[\r\n\0]/.test(value)
}

function isValidPatternTerm(value) {
  return typeof value === 'string' && value.length > 0
}

function parseLiteralTerms(literal, ToolArgsError) {
  if (isValidLiteral(literal)) {
    assertSafeGrepLiteral(literal, ToolArgsError)
    return [literal]
  }
  if (!Array.isArray(literal) || literal.length === 0 || !literal.every(isValidLiteral)) {
    throw new ToolArgsError([INVALID_LITERAL_MESSAGE])
  }
  for (const term of literal) assertSafeGrepLiteral(term, ToolArgsError)
  return [...new Set(literal)]
}

function parsePatternTerms(pattern, ToolArgsError) {
  if (isValidPatternTerm(pattern)) {
    assertSafeGrepPattern(pattern, ToolArgsError)
    return [pattern]
  }
  if (!Array.isArray(pattern) || pattern.length === 0 || !pattern.every(isValidPatternTerm)) {
    throw new ToolArgsError([INVALID_PATTERN_MESSAGE])
  }
  for (const term of pattern) assertSafeGrepPattern(term, ToolArgsError)
  return [...new Set(pattern)]
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function combinePatternTerms(terms) {
  return terms.length === 1 ? terms[0] : terms.map(term => `(?:${term})`).join('|')
}

function formatLiteralDisplay(literal) {
  if (typeof literal === 'string') return literal
  if (!Array.isArray(literal) || literal.length === 0 || !literal.every(item => typeof item === 'string')) {
    return undefined
  }
  return literal.length === 1 ? literal[0] : literal.map(item => JSON.stringify(item)).join(' | ')
}

function formatPatternDisplay(pattern) {
  if (!Array.isArray(pattern) || pattern.length === 0 || !pattern.every(item => typeof item === 'string')) {
    return undefined
  }
  return pattern.length === 1 ? pattern[0] : pattern.join(' | ')
}

function displayArgs(args) {
  const literalDisplay = formatLiteralDisplay(args?.literal)
  if (literalDisplay !== undefined) {
    const { literal: _literal, ...options } = args
    return { ...options, pattern: literalDisplay }
  }
  const patternDisplay = formatPatternDisplay(args?.pattern)
  if (patternDisplay !== undefined) {
    return { ...args, pattern: patternDisplay }
  }
  return args
}

export function withLiteralGrep(grep, { maxMatches, ToolArgsError, HarnessError }) {
  const { parameters } = grep
  return {
    ...grep,
    origin: grep,
    description: 'Search file contents with literal (exact text) or pattern (regex). Returns collected hits in matches;'
      + ` direct inspect previews up to ${maxMatches} numbered matches, and larger result sets can be filtered or grouped in code.`,
    parameters: {
      ...parameters,
      properties: {
        literal: {
          oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
          description: 'Exact single-line text or list of texts (matches any entry), matched verbatim, e.g. ".copy(" or [".copy(", ".clone("].',
        },
        ...parameters.properties,
        pattern: {
          oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
          description: 'Regex or list of regexes (matches any entry). Write JS regex literals like /\\b(copy|clone)\\(/ or [/foo\\(/i, /bar\\(/]; use String.raw`...` only for ripgrep-specific syntax.',
        },
      },
      required: parameters.required.filter(name => name !== 'pattern'),
    },
    async execute(args, exec) {
      const { literal, ...options } = args ?? {}
      const hasLiteral = literal !== undefined
      const hasPattern = options.pattern !== undefined
      if (hasLiteral === hasPattern) {
        throw new ToolArgsError(['grep requires exactly one of literal or pattern'])
      }
      assertSafePath(options.path, 'path', ToolArgsError)
      assertSafePath(options.include, 'include', ToolArgsError)
      if (hasLiteral) {
        const terms = parseLiteralTerms(literal, ToolArgsError)
        // Only the ripgrep pattern needs escaping. Keep the original text in the call and result cards.
        const pattern = terms.map(escapeRegex).join('|')
        return grep.execute({ ...options, pattern }, exec)
      }

      const terms = parsePatternTerms(options.pattern, ToolArgsError)
      const pattern = combinePatternTerms(terms)
      try {
        return await grep.execute({ ...options, pattern }, exec)
      } catch (error) {
        throw enhanceGrepPatternError(error, { HarnessError })
      }
    },
    presentCall(args) {
      return grep.presentCall(displayArgs(args))
    },
    presentResult(args, result) {
      return grep.presentResult(displayArgs(args), result)
    },
  }
}
