// DSH appends the program guidance separately from the Node runtime's state notice.
const escalationGuidance = ' A sandbox escalation approves this complete program and its nested tool calls for one execution only.'
  + ' Request wider access only after evidence of a denial. Earlier effects may already have completed: inspect them before explicitly retrying.'
  + ' Programs are never replayed automatically.'
const escalationState = ' Approved sandbox escalations use a fresh environment and discard its variables afterward.'

function withoutEscalation(entry) {
  const overrides = {
    origin: entry,
    get description() {
      return entry.description.replace(escalationGuidance, '').replace(escalationState, '')
    },
    get parameters() {
      const schema = entry.parameters
      const properties = { ...schema.properties }
      delete properties.sandbox_permissions
      delete properties.justification
      return { ...schema, properties }
    },
  }
  // Do not evaluate the runtime-dependent getters while mounting the registry.
  return Object.create(Object.getPrototypeOf(entry), {
    ...Object.getOwnPropertyDescriptors(entry),
    ...Object.getOwnPropertyDescriptors(overrides),
  })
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
      const fullAccess = withoutEscalation(entry)
      function entryFor(scope) {
        const session = scope?.session
        if (session === undefined) return entry
        const policy = ctx.get('sandboxPolicy')?.resolve({ session })
        return policy?.mode === 'danger-full-access' ? fullAccess : entry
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
