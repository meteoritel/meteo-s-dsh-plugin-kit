import { PERSONA_SECTION_NAME, SUPPORTED_PRESETS } from './state.js'

export function createPersonaOverrideController({ systemPrompt, readState, resolvePersona }) {
  const roots = new Map()
  const overrides = new Map()

  function effectiveDocument(agent) {
    const root = roots.get(agent)
    if (!root) return
    const target = readState(agent.session)
    if (!SUPPORTED_PRESETS.includes(target.preset)) return

    const selection = root === agent ? target : readState(root.session)
    if (selection.enabled) return resolvePersona(selection.selectedPersonaId).doc
  }

  function release(agent) {
    const dispose = overrides.get(agent)
    if (dispose === undefined) return
    overrides.delete(agent)
    dispose()
  }

  function sync(agent) {
    if (!effectiveDocument(agent)) {
      release(agent)
      return
    }
    if (overrides.has(agent)) return

    const dispose = agent.ctx.systemPrompt.section({
      name: PERSONA_SECTION_NAME,
      order: systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
      interpolate: false,
      text: () => effectiveDocument(agent)?.body ?? '',
    })
    overrides.set(agent, dispose)
  }

  function bind(agent, root) {
    roots.set(agent, root)
    sync(agent)
  }

  function unbind(agent) {
    for (const [target, root] of roots) {
      if (target !== agent && root !== agent) continue
      roots.delete(target)
      release(target)
    }
  }

  function syncSession(session) {
    for (const [agent, root] of roots) {
      if (agent.session === session || root.session === session) sync(agent)
    }
  }

  function syncAll() {
    for (const agent of roots.keys()) sync(agent)
  }

  function dispose() {
    roots.clear()
    for (const agent of overrides.keys()) release(agent)
  }

  return { bind, unbind, syncSession, syncAll, dispose }
}
