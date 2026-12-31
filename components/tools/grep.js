function displayArgs(args) {
  if (typeof args?.literal !== 'string') return args
  const { literal, ...options } = args
  return { ...options, pattern: literal }
}

export function withLiteralGrep(grep, { maxMatches, ToolArgsError }) {
  const { parameters } = grep
  return {
    ...grep,
    origin: grep,
    description: 'Search file contents. Supply exactly one of literal or pattern. matches contains all collected hits; incomplete flags gaps in search coverage.'
      + ` Direct inspection previews up to ${maxMatches} numbered matches and may clip long lines. Invalid regexes reject; raw output overflow requires a narrower search.`,
    parameters: {
      ...parameters,
      properties: {
        literal: { type: 'string', description: 'Exact non-empty single-line text without NUL, e.g. ".copy(". Do not escape regex characters.' },
        ...parameters.properties,
        pattern: {
          ...parameters.properties.pattern,
          description: 'Non-empty ripgrep regex, passed unchanged. Preserve backslashes with String.raw`\\.(copy|clone)\\(`.',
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
      if (typeof literal !== 'string' || literal.length === 0 || /[\r\n\0]/.test(literal)) {
        throw new ToolArgsError(['literal must be a non-empty single-line string without NUL'])
      }

      // Only the ripgrep pattern needs escaping. Keep the original text in the call and result cards.
      const pattern = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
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
