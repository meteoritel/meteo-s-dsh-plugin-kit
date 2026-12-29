export const PERSONA_API_PATH = '/meteo-persona/api/document'
export const PERSONA_API_BODY_LIMIT = 1024 * 1024

// Persisted in session logs and projection snapshots; keep stable across releases.
export const PROJECTION_KEY = 'coreutilsPersona'
export const COMMAND_NAME = 'coreutils-persona'

export const PERSONA_SECTION_NAME = 'deployment:persona-prefix'
export const PERSONA_ID_PATTERN = /^[a-z0-9-]+$/
export const PERSONA_FORMAT_VERSION = 1
export const STATE_VERSION = 4
export const SUPPORTED_PRESETS = Object.freeze(['standard', 'ptc', 'cordis'])

export const PANE_KEY = 'coreutils-persona'
export const LOCALE_NS = 'coreutils-persona'

export const personaCommand = Object.freeze({
  on: (id) => (id ? `/${COMMAND_NAME} on ${id}` : `/${COMMAND_NAME} on`),
  off: () => `/${COMMAND_NAME} off`,
  select: (id) => `/${COMMAND_NAME} select ${id}`,
})
