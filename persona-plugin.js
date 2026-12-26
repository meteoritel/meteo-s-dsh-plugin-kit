import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PersonaCatalog } from './persona-catalog.js'
import { createPersonaOverrideController } from './persona-runtime.js'
import {
  COMMAND_NAME,
  createPersonaProjection,
  parsePersonaCommandArgs,
} from './persona-state.js'

export const name = 'coreutils-persona'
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
  const userDir = resolveUserDir(config.personaDir)
  const dirs = [fileURLToPath(new URL('./personas/', import.meta.url))]
  if (userDir) dirs.push(userDir)

  const catalog = new PersonaCatalog({ dirs, logger: ctx.logger('coreutils-persona') })
  catalog.load()
  ctx.effect(() => {
    catalog.start()
    return () => catalog.close()
  })

  const projectionHandle = await ctx.sessionProjections.register(createPersonaProjection(() => catalog.getSnapshot()))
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
    getPersona: (id) => catalog.get(id),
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

  syncVisibleAgents()
}
