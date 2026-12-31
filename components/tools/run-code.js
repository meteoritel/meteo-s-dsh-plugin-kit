import { withoutEscalation } from './permissions.js'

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

  // Keep policy and recovery on the root; move intact provider instructions, including its Node API restrictions.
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

  const [syntax, strings, state, environment, recovery] = paragraphs
  return {
    description: description.slice(0, start) + recovery + description.slice(start + text.length),
    sdk: [syntax, text.slice(from), strings, state, environment].join('\n\n'),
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
