import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PersonaCatalog } from './catalog.js'
import { createPersonaHttpHandler, PERSONA_API_PATH } from './http.js'
import { PersonaOperations } from './operations.js'
import { resolveUserPersonaDir } from './paths.js'
import { createPersonaOverrideController } from './runtime.js'
import { UserPersonaStore } from './store.js'
import {
  COMMAND_NAME,
  createPersonaProjection,
  parsePersonaCommandArgs,
} from './state.js'

export const name = 'meteo-persona'
export const inject = ['sessionProjections', 'commands', 'systemPrompt', 'agents']

function resolveUserDir(rawDir) {
  if (typeof rawDir !== 'string' || rawDir.trim() === '') return null
  const trimmed = rawDir.trim()
  if (trimmed === '~') return os.homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2))
  }
  return path.resolve(trimmed)
}

export async function apply(ctx, config = {}) {
  const importedDir = resolveUserDir(config.personaDir)
  const userDir = resolveUserPersonaDir()
  const store = new UserPersonaStore({ dir: userDir })
  store.ensureDir()
  const logger = ctx.logger('meteo-persona')

  const sources = [{
    origin: 'bundled',
    dir: fileURLToPath(new URL('./personas/', import.meta.url)),
    format: 'author',
  }]
  if (importedDir) {
    sources.push({ origin: 'imported', dir: importedDir, format: 'author' })
  }
  sources.push({ origin: 'user', dir: userDir, format: 'user' })

  const catalog = new PersonaCatalog({ sources, logger })
  catalog.load()
  const operations = new PersonaOperations({ store, catalog })
  ctx.effect(() => {
    catalog.start()
    return () => catalog.close()
  })

  const projectionHandle = await ctx.sessionProjections.register(createPersonaProjection({
    getCatalogSnapshot: () => catalog.getSnapshot(),
    resolvePersona: (selectedPersonaId) => catalog.resolve(selectedPersonaId),
  }))
  ctx.effect(() => () => projectionHandle.dispose())

  ctx.commands.register({
    name: COMMAND_NAME,
    description: 'Toggle or select the injected persona prompt for this session',
    input: { hint: 'on [id] | off | select <id>' },
    handler: ({ rawInput }) => {
      let parsed
      try {
        parsed = parsePersonaCommandArgs(rawInput)
      } catch (error) {
        return { kind: 'error', text: error.message }
      }
      if (parsed.personaId !== undefined && !catalog.get(parsed.personaId)) {
        return { kind: 'error', text: `Persona file not found: ${parsed.personaId}` }
      }
      return { kind: 'success' }
    },
  })

  const overrides = createPersonaOverrideController({
    systemPrompt: ctx.systemPrompt,
    readState: (session) => projectionHandle.stateOf(session),
    resolvePersona: (selectedPersonaId) => catalog.resolve(selectedPersonaId),
  })

  const syncVisibleAgents = () => {
    for (const agent of ctx.agents.list()) overrides.sync(agent)
  }

  const unsubscribeCatalog = catalog.subscribe(syncVisibleAgents)
  ctx.effect(() => () => {
    unsubscribeCatalog()
    overrides.dispose()
  })

  ctx.on('agent/created', ({ agent }) => overrides.sync(agent))
  ctx.on('agent/disposed', ({ agent }) => overrides.remove(agent))
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'command/done' && event.type !== 'agent-preset/selected') return
    const agent = ctx.agents.get(session.id)
    if (agent !== undefined) overrides.sync(agent)
  })

  ctx.inject(['webServer'], (webCtx) => {
    const handler = createPersonaHttpHandler({ operations, logger })
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: PERSONA_API_PATH,
      auth: 'required',
      handler,
    }))
  })

  syncVisibleAgents()
}
