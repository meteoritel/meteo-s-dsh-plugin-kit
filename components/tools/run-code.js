import { withoutEscalation } from './permissions.js'

export const STRING_GUIDANCE = [
  'For grep regexes, write JS regex literals (e.g. /\\b(copy|clone)\\(/ or [/foo\\(/i, /bar\\(/]), or String.raw`...` only for ripgrep-specific syntax; keep ordinary quoted strings for plain text without regex escapes.',
  "Write file paths with forward slashes (e.g. 'src/app.ts', 'C:/work/file.ts') or String.raw`...`.",
  "Build multi-line file contents, patches, and reports as an array of single-line strings joined with '\\n'; wrap lines containing double quotes in single quotes (or use JSON.stringify for structured snippets) so quotes stay clean.",
  "Keep inline bash commands short and direct; for multi-line scripts or scripts containing regexes, Windows paths, or nested quotes (such as Python snippets), use a single-quoted heredoc (e.g. python - <<'EOF' ... EOF) or write a script file first and run it.",
].join(' ')

export function runCodeGuidance(description, runtime) {
  const original = { description, sdk: '' }
  if (runtime?.programFormat !== 'scoped-repl') {
    return original
  }

  const text = runtime.executionInstructions
  const start = description.indexOf(text)
  if (!text.startsWith('The program contains TypeScript REPL statements; ') || start < 0 || start !== description.lastIndexOf(text)) {
    return original
  }

  // Keep policy and recovery on the root; move intact provider instructions and replace string escaping rules.
  const sections = [
    'Use the raw form of a template literal only for short text',
    'The program runs in strict mode:',
    text.includes('Module loading (import, require, and module)')
      ? 'Module loading (import, require, and module)' : 'Use await import(...) for modules;',
    'Timeout and cancellation results say whether retained variables were preserved or cleared.',
    'Await tools and cleanup before the program ends; unfinished tools reject.',
  ]
  const paragraphs = []
  let from = 0
  for (const section of sections) {
    const at = text.indexOf(section)
    if (at <= from || at !== text.lastIndexOf(section) || text.slice(at - 2, at) !== '. ') {
      return original
    }
    paragraphs.push(text.slice(from, at - 1))
    from = at
  }

  const [syntax, _strings, state, environment, recovery] = paragraphs
  return {
    description: description.slice(0, start) + recovery + description.slice(start + text.length),
    sdk: [syntax, text.slice(from), STRING_GUIDANCE, state, environment].join('\n\n'),
  }
}

export function withSessionPermissions(ctx) {
  const tools = ctx.tools
  let nativeEntry
  return {
    __proto__: tools,
    setRoot(registry) {
      const [entry] = registry.getAll()
      nativeEntry = entry
      // ToolStep and host wrappers key declarations by identity, not by tool name.
      const guided = Object.create(Object.getPrototypeOf(entry), {
        ...Object.getOwnPropertyDescriptors(entry),
        ...Object.getOwnPropertyDescriptors({
          origin: entry,
          get description() {
            return runCodeGuidance(entry.description, ctx.get('ptcRuntime')).description
          },
        }),
      })
      const fullAccess = withoutEscalation(guided)
      function entryFor(scope) {
        const policy = ctx.get('sandboxPolicy')
        if (!scope?.session || !policy) return entry
        return policy.resolve({ session: scope.session }).mode === 'danger-full-access' ? fullAccess : guided
      }

      return tools.setRoot({
        register: tool => registry.register(tool),
        include: source => registry.include(source),
        get: (name, scope) => name === entry.name ? entryFor(scope) : undefined,
        getAll: scope => [entryFor(scope)],
      })
    },
    getAll(scope) {
      // The native retained-state reminder checks its own entry by reference.
      return tools.getAll(scope).map(tool => {
        for (let source = tool; source !== undefined; source = source.origin) {
          if (source === nativeEntry) return nativeEntry
        }
        return tool
      })
    },
  }
}
