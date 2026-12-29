import { hasFullAccess, withoutEscalation } from './permissions.js'

export function withSessionPermissions(ctx) {
  const tools = ctx.tools
  let nativeEntry
  return {
    __proto__: tools,
    setRoot(registry) {
      const [entry] = registry.getAll()
      nativeEntry = entry
      // ToolStep and host wrappers key declarations by identity, not by tool name.
      const fullAccess = withoutEscalation(entry, 'program')
      function entryFor(scope) {
        return hasFullAccess(ctx, scope) ? fullAccess : entry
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
