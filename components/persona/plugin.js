import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { kitDataPath } from '../../shared/identity.js'
import { PersonaCatalog } from './catalog.js'
import { createPersonaHttpHandler, PERSONA_API_PATH } from './http.js'
import { PersonaOperations } from './operations.js'
import { createPersonaOverrideController } from './runtime.js'
import { UserPersonaStore } from './store.js'
import {
  AGENT_PRESET,
  COMMAND_NAME,
  PROJECTION_KEY,
  createPersonaProjection,
  parsePersonaCommandArgs,
} from './state.js'

export const name = 'meteo-persona'
export const inject = ['sessionProjections', 'commands', 'systemPrompt', 'agents']

function isSubagent(agent) {
  return agent.session.header.origin === 'subagent'
}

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
  const userDir = kitDataPath('personas')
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

  const projectionHandle = await ctx.sessionProjections.register(createPersonaProjection())
  ctx.effect(() => () => projectionHandle.dispose())

  ctx.commands.register({
    name: COMMAND_NAME,
    description: 'Toggle or select the persona prompt for this session and its local subagents',
    input: { hint: 'on [id] | off | select <id>' },
    handler: ({ agent, rawInput }) => {
      if (isSubagent(agent)) {
        return { kind: 'error', text: 'Change the persona in the root session.' }
      }
      if (projectionHandle.stateOf(agent.session).preset !== AGENT_PRESET) {
        return { kind: 'error', text: 'Persona prompts are available only in Agent Mode.' }
      }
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

  const unsubscribeCatalog = catalog.subscribe(overrides.syncAll)
  const unsubscribeProjection = ctx.sessionProjections.onChanged((session, key) => {
    if (key === PROJECTION_KEY) overrides.syncSession(session)
  })
  ctx.effect(() => () => {
    unsubscribeProjection()
    unsubscribeCatalog()
    overrides.dispose()
  })

  // A local child has no runtime owner until subagent/start publishes it.
  ctx.on('agent/created', ({ agent }) => {
    if (!isSubagent(agent)) overrides.bind(agent, agent)
  })
  ctx.on('agent/disposed', ({ agent }) => overrides.unbind(agent))
  ctx.on('subagent/start', (info) => {
    if (!info.local) return
    const subagents = ctx.get('subagents')
    if (!subagents) return
    const child = ctx.agents.get(info.id)
    overrides.bind(child, subagents.rootOf(child))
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

  const subagents = ctx.get('subagents')
  for (const agent of ctx.agents.list()) {
    if (!isSubagent(agent)) {
      overrides.bind(agent, agent)
      continue
    }
    if (!subagents) continue

    let root
    try {
      root = subagents.rootOf(agent)
    } catch (error) {
      // Hot loading can observe a child between creation and publication.
      if (error?.code === 'UNAUTHORIZED') continue
      throw error
    }
    overrides.bind(agent, root)
  }
}
