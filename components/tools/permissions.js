const ESCALATION_GUIDANCE = [
  ' A sandbox escalation approves this complete program and its nested tool calls for one execution only.'
    + ' Request wider access only after evidence of a denial. Earlier effects may already have completed: inspect them before explicitly retrying.'
    + ' Programs are never replayed automatically.',
  ' Approved sandbox escalations use a fresh environment and discard its variables afterward.',
]

export function withoutEscalation(entry) {
  const overrides = {
    origin: entry,
    get description() {
      let text = entry.description
      for (const guidance of ESCALATION_GUIDANCE) {
        text = text.replace(guidance, '')
      }
      return text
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
