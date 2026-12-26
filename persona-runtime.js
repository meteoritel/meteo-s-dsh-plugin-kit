import { PERSONA_SECTION_NAME, SUPPORTED_PRESETS } from './persona-state.js'

export function createPersonaOverrideController({ systemPrompt, readState, getPersona }) {
  const overrides = new Map()

  function isActive(agent) {
    const state = readState(agent.session)
    return SUPPORTED_PRESETS.includes(state.preset) && state.enabled && getPersona(state.personaId) !== undefined
  }

  function remove(agent) {
    const dispose = overrides.get(agent)
    if (dispose === undefined) return
    overrides.delete(agent)
    dispose()
  }

  function sync(agent) {
    if (!isActive(agent)) {
      remove(agent)
      return
    }
    if (overrides.has(agent)) return

    const dispose = agent.ctx.systemPrompt.section({
      name: PERSONA_SECTION_NAME,
      order: systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
      interpolate: false,
      text: () => {
        const state = readState(agent.session)
        const doc = getPersona(state.personaId)
        return doc === undefined ? '' : doc.body
      },
    })
    overrides.set(agent, dispose)
  }

  function dispose() {
    for (const agent of [...overrides.keys()]) remove(agent)
  }

  return { sync, remove, dispose }
}
