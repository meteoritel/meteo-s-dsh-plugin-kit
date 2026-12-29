import { isDeepStrictEqual } from 'node:util'

// DSH appends the program guidance separately from the Node runtime's state notice.
const escalationGuidance = ' A sandbox escalation approves this complete program and its nested tool calls for one execution only.'
  + ' Request wider access only after evidence of a denial. Earlier effects may already have completed: inspect them before explicitly retrying.'
  + ' Programs are never replayed automatically.'
const escalationState = ' Approved sandbox escalations use a fresh environment and discard its variables afterward.'
const pipeDenial = 'That EPERM is the documented boundary: do not retry the command another way — '
const pipeAlternative = 'restructure it to avoid capturing output.'

function projectDescription(description, family) {
  if (family === 'program') return description.replace(escalationGuidance, '').replace(escalationState, '')
  if (family === 'command') {
    return description.replace(`${pipeDenial}escalate the exact command once or ${pipeAlternative}`, pipeDenial + pipeAlternative)
  }
  return description
}

export function hasFullAccess(ctx, scope) {
  const session = scope?.session
  return session !== undefined && ctx.get('sandboxPolicy')?.resolve({ session }).mode === 'danger-full-access'
}

export function withoutEscalation(entry, family) {
  const overrides = {
    origin: entry,
    get description() {
      return projectDescription(entry.description, family)
    },
    get parameters() {
      const schema = entry.parameters
      const properties = { ...schema.properties }
      delete properties.sandbox_permissions
      delete properties.justification
      const projected = { ...schema, properties }
      if (schema.required) {
        projected.required = schema.required.filter(name => name !== 'sandbox_permissions' && name !== 'justification')
        if (!projected.required.length) delete projected.required
      }
      return projected
    },
  }
  // Runtime controls can change after registration; don't snapshot getters when wrapping a tool.
  return Object.create(Object.getPrototypeOf(entry), {
    ...Object.getOwnPropertyDescriptors(entry),
    ...Object.getOwnPropertyDescriptors(overrides),
  })
}

export function nativeDeclarations(ctx, registry, fields) {
  const families = Object.entries(fields)
  // ToolStep and the execution host cache compare definitions by identity, not by name.
  const projections = new WeakMap()

  function project(entry) {
    const { type, properties } = entry.parameters
    if (type !== 'object' || !properties?.sandbox_permissions || !properties.justification) return entry
    const match = families.find(([, pair]) =>
      isDeepStrictEqual(properties.sandbox_permissions, pair.sandbox_permissions)
      && isDeepStrictEqual(properties.justification, pair.justification))
    if (!match) return entry

    if (!projections.has(entry)) projections.set(entry, withoutEscalation(entry, match[0]))
    return projections.get(entry)
  }

  return {
    register: tool => registry.register(tool),
    include: source => registry.include(source),
    get(name, scope) {
      const entry = registry.get(name, scope)
      return entry && hasFullAccess(ctx, scope) ? project(entry) : entry
    },
    getAll(scope) {
      const entries = registry.getAll(scope)
      return hasFullAccess(ctx, scope) ? entries.map(project) : entries
    },
  }
}
