import { z } from 'zod'
import { PERSONA_ID_PATTERN, isValidPersonaId } from './persona-catalog.js'

export const PROJECTION_KEY = 'coreutilsPersona'
export const COMMAND_NAME = 'coreutils-persona'
export const PERSONA_SECTION_NAME = 'deployment:persona-prefix'
export const SUPPORTED_PRESETS = Object.freeze(['standard', 'ptc', 'cordis'])
export const DEFAULT_PERSONA_ID = 'default'
export const STATE_VERSION = 2

export function parsePersonaCommandArgs(rawInput) {
  const trimmed = (rawInput || '').trim()
  const tokens = trimmed ? trimmed.split(/\s+/) : []

  if (tokens[0] === 'on' && tokens.length <= 2) {
    if (tokens[1] !== undefined && !isValidPersonaId(tokens[1])) {
      throw new Error(`Invalid persona id: ${tokens[1]}`)
    }
    return tokens[1] ? { action: 'on', personaId: tokens[1] } : { action: 'on' }
  }
  if (tokens[0] === 'off' && tokens.length === 1) {
    return { action: 'off' }
  }
  if (tokens[0] === 'select' && tokens.length === 2) {
    if (!isValidPersonaId(tokens[1])) {
      throw new Error(`Invalid persona id: ${tokens[1]}`)
    }
    return { action: 'select', personaId: tokens[1] }
  }
  throw new Error('Usage: /coreutils-persona on [id] | off | select <id>')
}

export function initPersonaState(header) {
  return {
    preset: header && typeof header.agentPreset === 'string' ? header.agentPreset : null,
    enabled: false,
    personaId: DEFAULT_PERSONA_ID,
    pending: {},
  }
}

export function applyPersonaState(state, event) {
  if (!event || typeof event.type !== 'string' || !event.data) return state

  if (event.type === 'agent-preset/selected') {
    const preset = event.data.agentPreset
    if (typeof preset !== 'string' || preset === state.preset) return state
    return { ...state, preset }
  }

  const commandId = event.data.commandId

  if (event.type === 'command/run') {
    if (event.data.name !== COMMAND_NAME || typeof commandId !== 'string') return state
    const args = typeof event.data.args === 'string' ? event.data.args : ''
    return { ...state, pending: { ...state.pending, [commandId]: args } }
  }

  if (event.type === 'command/done') {
    if (typeof commandId !== 'string' || !Object.hasOwn(state.pending, commandId)) return state
    const nextPending = { ...state.pending }
    const rawArgs = nextPending[commandId]
    delete nextPending[commandId]

    if (event.data.kind !== 'success') {
      return { ...state, pending: nextPending }
    }

    let parsed
    try {
      parsed = parsePersonaCommandArgs(rawArgs)
    } catch {
      return { ...state, pending: nextPending }
    }

    if (parsed.action === 'on') {
      return { ...state, enabled: true, personaId: parsed.personaId ?? state.personaId, pending: nextPending }
    }
    if (parsed.action === 'off') {
      return { ...state, enabled: false, pending: nextPending }
    }
    return { ...state, personaId: parsed.personaId, pending: nextPending }
  }

  return state
}

export const stateSchema = z.object({
  preset: z.string().nullable(),
  enabled: z.boolean(),
  personaId: z.string().regex(PERSONA_ID_PATTERN),
  pending: z.record(z.string().min(1), z.string()),
})

export const viewSchema = z.object({
  preset: z.string().nullable(),
  supported: z.boolean(),
  enabled: z.boolean(),
  personaId: z.string(),
  personas: z.array(z.object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
  })),
})

export function createPersonaProjection(getCatalogSnapshot) {
  let cachedKey = null
  let cachedView = null

  return {
    key: PROJECTION_KEY,
    stateSchema,
    init: initPersonaState,
    apply: applyPersonaState,
    stateVersion: STATE_VERSION,
    wire: {
      viewSchema,
      summary: false,
      view(state) {
        const catalogSnapshot = getCatalogSnapshot()
        const key = `${state.preset ?? ''}|${state.enabled}|${state.personaId}|${catalogSnapshot.revision}`
        if (key === cachedKey && cachedView !== null) return cachedView
        cachedKey = key
        cachedView = {
          preset: state.preset,
          supported: SUPPORTED_PRESETS.includes(state.preset),
          enabled: state.enabled,
          personaId: state.personaId,
          personas: catalogSnapshot.items,
        }
        return cachedView
      },
    },
  }
}
