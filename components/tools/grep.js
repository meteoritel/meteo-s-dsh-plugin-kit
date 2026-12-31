const INVALID_LITERAL_MESSAGE = 'literal must be a non-empty single-line string or non-empty array of them without NUL'

function isValidLiteral(value) {
  return typeof value === 'string' && value.length > 0 && !/[\r\n\0]/.test(value)
}

function parseLiteralTerms(literal, ToolArgsError) {
  if (isValidLiteral(literal)) return [literal]
  if (!Array.isArray(literal) || literal.length === 0 || !literal.every(isValidLiteral)) {
    throw new ToolArgsError([INVALID_LITERAL_MESSAGE])
  }
  return [...new Set(literal)]
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function formatLiteralDisplay(literal) {
  if (typeof literal === 'string') return literal
  if (!Array.isArray(literal) || literal.length === 0 || !literal.every(item => typeof item === 'string')) {
    return undefined
  }
  return literal.length === 1 ? literal[0] : literal.map(item => JSON.stringify(item)).join(' | ')
}

function displayArgs(args) {
  const display = formatLiteralDisplay(args?.literal)
  if (display === undefined) return args
  const { literal: _literal, ...options } = args
  return { ...options, pattern: display }
}

export function withLiteralGrep(grep, { maxMatches, ToolArgsError }) {
  const { parameters } = grep
  return {
    ...grep,
    origin: grep,
    description: 'Search file contents using either literal or pattern. Returns collected hits in matches;'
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
          ...parameters.properties.pattern,
          description: 'Ripgrep regex passed verbatim; use String.raw`\\.(copy|clone)\\(` to preserve backslashes.',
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
      if (!hasLiteral) return grep.execute(args, exec)

      const terms = parseLiteralTerms(literal, ToolArgsError)
      // Only the ripgrep pattern needs escaping. Keep the original text in the call and result cards.
      const pattern = terms.map(escapeRegex).join('|')
      return grep.execute({ ...options, pattern }, exec)
    },
    presentCall(args) {
      return grep.presentCall(displayArgs(args))
    },
    presentResult(args, result) {
      return grep.presentResult(displayArgs(args), result)
    },
  }
}
