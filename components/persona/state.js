import { z } from 'zod'
import { PERSONA_ID_PATTERN, isValidPersonaId } from './document.js'

export const PROJECTION_KEY = 'coreutilsPersona'
export const COMMAND_NAME = 'coreutils-persona'
export const PERSONA_SECTION_NAME = 'deployment:persona-prefix'
export const SUPPORTED_PRESETS = Object.freeze(['standard', 'ptc', 'cordis'])
export const STATE_VERSION = 4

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
    enabled: true,
    selectedPersonaId: null,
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
      return {
        ...state,
        enabled: true,
        selectedPersonaId: parsed.personaId ?? state.selectedPersonaId,
        pending: nextPending,
      }
    }
    if (parsed.action === 'off') {
      return { ...state, enabled: false, pending: nextPending }
    }
    return { ...state, selectedPersonaId: parsed.personaId, pending: nextPending }
  }

  return state
}

export const stateSchema = z.object({
  preset: z.string().nullable(),
  enabled: z.boolean(),
  selectedPersonaId: z.string().regex(PERSONA_ID_PATTERN).nullable(),
  pending: z.record(z.string().min(1), z.string()),
})

const sourceSchema = z.enum(['bundled', 'imported', 'user'])

export const viewSchema = z.object({
  preset: z.string().nullable(),
  supported: z.boolean(),
  enabled: z.boolean(),
  selectedPersonaId: z.string().nullable(),
  effectivePersonaId: z.string().nullable(),
  missingPersonaId: z.string().nullable(),
  personas: z.array(z.object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    origin: sourceSchema,
  })),
})

export function createPersonaProjection({ getCatalogSnapshot, resolvePersona }) {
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
        const resolution = resolvePersona(state.selectedPersonaId)
        const effectivePersonaId = resolution.doc === undefined ? null : resolution.doc.id
        const key = [
          state.preset ?? '',
          state.enabled,
          state.selectedPersonaId ?? '',
          effectivePersonaId ?? '',
          resolution.missingPersonaId ?? '',
          catalogSnapshot.revision,
        ].join('|')
        if (key === cachedKey && cachedView !== null) return cachedView
        cachedKey = key
        cachedView = {
          preset: state.preset,
          supported: SUPPORTED_PRESETS.includes(state.preset),
          enabled: state.enabled,
          selectedPersonaId: state.selectedPersonaId,
          effectivePersonaId,
          missingPersonaId: resolution.missingPersonaId,
          personas: catalogSnapshot.items,
        }
        return cachedView
      },
    },
  }
}
