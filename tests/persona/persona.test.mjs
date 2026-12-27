import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { PersonaCatalog, parsePersonaMarkdown } from '../../components/persona/catalog.js'
import { apply } from '../../components/persona/plugin.js'
import { createPersonaOverrideController } from '../../components/persona/runtime.js'
import {
  COMMAND_NAME,
  DEFAULT_PERSONA_ID,
  PERSONA_SECTION_NAME,
  PROJECTION_KEY,
  STATE_VERSION,
  applyPersonaState,
  createPersonaProjection,
  initPersonaState,
  parsePersonaCommandArgs,
  stateSchema,
  viewSchema,
} from '../../components/persona/state.js'

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coreutils-persona-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function writePersona(dir, fileName, { id, name, body, extra = '' }) {
  const content = `---\nid: ${id}\nname: ${name}\n${extra}---\n${body}\n`
  fs.writeFileSync(path.join(dir, fileName), content, 'utf8')
}

function runCommandEvent(state, commandId, args, kind = 'success') {
  const afterRun = applyPersonaState(state, {
    type: 'command/run',
    data: { commandId, name: COMMAND_NAME, args: ` ${args}` },
  })
  return applyPersonaState(afterRun, {
    type: 'command/done',
    data: { commandId, kind },
  })
}

test('parses flat frontmatter and keeps body verbatim without interpolation', () => {
  const source = '---\r\n# comment\r\nid: "cat-persona"\r\nname: \'Cat\'\r\ndescription: Test doc\r\n---\r\n\r\n你是猫娘，保留 {{model}} 与 {{custom}} 原样。\r\n第二行。\r\n'
  const doc = parsePersonaMarkdown(source, 'cat.md')
  assert.equal(doc.id, 'cat-persona')
  assert.equal(doc.name, 'Cat')
  assert.equal(doc.description, 'Test doc')
  assert.equal(doc.body, '你是猫娘，保留 {{model}} 与 {{custom}} 原样。\n第二行。')
  assert.equal(Object.isFrozen(doc), true)
})

test('derives id from filename when frontmatter omits id and rejects invalid boundaries', () => {
  const doc = parsePersonaMarkdown('---\nname: File Fallback\n---\nBody text\n', 'my-role.md')
  assert.equal(doc.id, 'my-role')

  const invalidCases = [
    ['no frontmatter', 'plain body'],
    ['unclosed frontmatter', '---\nid: ok\nname: Ok\n'],
    ['bad id', '---\nid: Bad_ID!\nname: Ok\n---\nbody'],
    ['missing name', '---\nid: ok\n---\nbody'],
    ['empty body', '---\nid: ok\nname: Ok\n---\n   \n'],
    ['nested value line', '---\nid: ok\nname: Ok\n  nested: x\n---\nbody'],
  ]
  for (const [label, input] of invalidCases) {
    assert.throws(() => parsePersonaMarkdown(input, 'bad.md'), /bad\.md/, label)
  }
})

test('merges directories with later-dir override, skips bad files, and notifies on watch changes', async (t) => {
  const builtinDir = makeTempDir(t)
  const realUserDir = makeTempDir(t)

  writePersona(builtinDir, 'default.md', { id: 'default', name: 'Builtin Default', body: 'builtin body' })
  writePersona(builtinDir, 'shared.md', { id: 'shared', name: 'Builtin Shared', body: 'builtin shared body' })
  writePersona(realUserDir, 'override.md', { id: 'shared', name: 'User Shared', body: 'user shared body' })
  fs.writeFileSync(path.join(builtinDir, 'broken.md'), 'not markdown frontmatter', 'utf8')

  const warnings = []
  const logger = { warn: (...args) => warnings.push(args.join(' ')) }
  const catalog = new PersonaCatalog({ dirs: [builtinDir, realUserDir, path.join(os.tmpdir(), 'nonexistent-persona-dir-xyz')], logger, debounceMs: 40 })
  catalog.load()

  assert.equal(catalog.get('shared').body, 'user shared body')
  assert.equal(catalog.get('shared').name, 'User Shared')
  assert.equal(catalog.get('default').body, 'builtin body')
  assert.equal(catalog.getSnapshot().items.length, 2)
  assert.ok(warnings.some((entry) => entry.includes('broken.md')))

  const firstSnapshot = catalog.getSnapshot()
  let notified = 0
  const unsubscribe = catalog.subscribe(() => { notified++ })
  catalog.start()

  writePersona(realUserDir, 'extra.md', { id: 'extra-role', name: 'Extra Role', body: 'extra body' })
  const deadline = Date.now() + 3000
  while (!catalog.get('extra-role') && Date.now() < deadline) {
    await delay(60)
  }

  assert.ok(catalog.get('extra-role'), 'watch must reload added persona file')
  assert.notEqual(catalog.getSnapshot(), firstSnapshot)
  assert.equal(catalog.getSnapshot().items.length, 3)
  assert.ok(notified >= 1)

  unsubscribe()
  catalog.close()
  const revisionAfterClose = catalog.getSnapshot().revision
  writePersona(realUserDir, 'late.md', { id: 'late-role', name: 'Late', body: 'late body' })
  await delay(150)
  assert.equal(catalog.getSnapshot().revision, revisionAfterClose, 'no reload after close')
})

test('command grammar accepts on/off/select and rejects malformed input', () => {
  assert.deepEqual(parsePersonaCommandArgs('  on  '), { action: 'on' })
  assert.deepEqual(parsePersonaCommandArgs(' on alpha-1 '), { action: 'on', personaId: 'alpha-1' })
  assert.deepEqual(parsePersonaCommandArgs('off'), { action: 'off' })
  assert.deepEqual(parsePersonaCommandArgs('select beta'), { action: 'select', personaId: 'beta' })
  assert.throws(() => parsePersonaCommandArgs('unknown'), /Usage: \/coreutils-persona/)
  assert.throws(() => parsePersonaCommandArgs('on Bad_ID'), /Invalid persona id/)
})

test('projection folds settled successful commands and preset selection, and replays deterministically', () => {
  const header = { agentPreset: 'standard' }
  let state = initPersonaState(header)
  assert.equal(state.enabled, true)
  assert.equal(state.preset, 'standard')
  assert.equal(state.personaId, DEFAULT_PERSONA_ID)

  const otherCommand = { type: 'command/run', data: { commandId: 'x', name: 'other', args: ' on bad ' } }
  assert.equal(applyPersonaState(state, otherCommand), state, 'unrelated events return same reference')

  state = runCommandEvent(state, 'c1', 'on alpha-1')
  assert.equal(state.enabled, true)
  assert.equal(state.personaId, 'alpha-1')

  state = runCommandEvent(state, 'c2', 'off', 'error')
  assert.equal(state.enabled, true, 'failed command must not change switch state')
  assert.deepEqual(state.pending, {})

  state = runCommandEvent(state, 'c3', 'select beta-2')
  assert.equal(state.personaId, 'beta-2')
  assert.equal(state.enabled, true)

  const presetEvent = { type: 'agent-preset/selected', data: { agentPreset: 'cordis' } }
  state = applyPersonaState(state, presetEvent)
  assert.equal(state.preset, 'cordis')
  assert.equal(applyPersonaState(state, presetEvent), state, 'same preset selection returns same reference')
  assert.equal(applyPersonaState(state, { type: 'agent-preset/selected', data: { agentPreset: null } }), state)

  state = runCommandEvent(state, 'c4', 'off')
  assert.equal(state.enabled, false)
  assert.deepEqual(stateSchema.parse(state), state)

  let replay = initPersonaState(header)
  const events = [
    { type: 'command/run', data: { commandId: 'c1', name: COMMAND_NAME, args: ' on alpha-1' } },
    { type: 'command/done', data: { commandId: 'c1', kind: 'success' } },
    { type: 'command/run', data: { commandId: 'c3', name: COMMAND_NAME, args: ' select beta-2' } },
    { type: 'command/done', data: { commandId: 'c3', kind: 'success' } },
    { type: 'agent-preset/selected', data: { agentPreset: 'cordis' } },
  ]
  for (const event of events) replay = applyPersonaState(replay, event)
  assert.deepEqual(replay, { ...state, personaId: 'beta-2', enabled: true, preset: 'cordis' })
})

test('projection wire view memoizes reference and marks unsupported presets', () => {
  let revision = 1
  const catalog = { getSnapshot: () => ({ revision, items: [{ id: 'default', name: 'Default', description: '' }] }) }
  const projection = createPersonaProjection(() => catalog.getSnapshot())
  assert.equal(projection.key, PROJECTION_KEY)
  assert.equal(projection.stateVersion, STATE_VERSION)
  assert.equal(projection.wire.summary, false)

  const minimalState = { ...initPersonaState({ agentPreset: 'minimal' }) }
  const view = projection.wire.view(minimalState)
  assert.equal(view.supported, false)
  assert.equal(projection.wire.view(minimalState), view, 'same state reuses view reference')
  assert.deepEqual(viewSchema.parse(view), view)

  revision = 2
  assert.notEqual(projection.wire.view(minimalState), view, 'catalog revision change produces fresh view')
})

function createSectionHarness() {
  const states = new Map()
  const personas = new Map()
  const registrations = []

  const systemPrompt = {
    getSectionOrder(name) {
      assert.equal(name, 'DEPLOYMENT_PERSONA_PREFIX')
      return 0
    },
  }

  function addAgent(id, preset, enabled = false, personaId = 'default') {
    const session = { id }
    const agent = {
      id,
      session,
      ctx: {
        systemPrompt: {
          section(def) {
            const entry = { agent, def, disposed: false }
            registrations.push(entry)
            return () => {
              entry.disposed = true
            }
          },
        },
      },
    }
    states.set(session, { preset, enabled, personaId, pending: {} })
    return agent
  }

  function activeDefs(agent) {
    return registrations.filter((entry) => entry.agent === agent && !entry.disposed).map((entry) => entry.def)
  }

  const controller = createPersonaOverrideController({
    systemPrompt,
    readState: (session) => states.get(session),
    getPersona: (id) => personas.get(id),
  })

  return { controller, states, personas, addAgent, activeDefs, registrations }
}

test('override controller registers only while enabled on a supported preset with an existing persona', () => {
  const h = createSectionHarness()
  const agent = h.addAgent('a', 'standard')
  h.personas.set('alpha', { id: 'alpha', body: 'alpha {{literal}} body' })

  h.controller.sync(agent)
  assert.equal(h.activeDefs(agent).length, 0, 'disabled agent gets no section override')

  h.states.get(agent.session).enabled = true
  h.states.get(agent.session).personaId = 'alpha'
  h.controller.sync(agent)
  assert.equal(h.activeDefs(agent).length, 1)
  const def = h.activeDefs(agent)[0]
  assert.equal(def.name, PERSONA_SECTION_NAME)
  assert.equal(def.order, 0)
  assert.equal(def.interpolate, false)
  assert.equal(def.complete, undefined)
  assert.equal(def.text({ session: agent.session }), 'alpha {{literal}} body')

  h.personas.set('alpha', { id: 'alpha', body: 'alpha updated body' })
  h.controller.sync(agent)
  assert.equal(h.activeDefs(agent).length, 1)
  assert.equal(h.activeDefs(agent)[0].text({ session: agent.session }), 'alpha updated body')

  h.states.get(agent.session).enabled = false
  h.controller.sync(agent)
  assert.equal(h.activeDefs(agent).length, 0, 'turning off releases the override so the preset persona applies')

  h.states.get(agent.session).enabled = true
  h.controller.sync(agent)
  assert.equal(h.activeDefs(agent).length, 1)

  h.states.get(agent.session).personaId = 'missing'
  h.controller.sync(agent)
  assert.equal(h.activeDefs(agent).length, 0)

  h.states.get(agent.session).personaId = 'alpha'
  h.controller.sync(agent)
  assert.equal(h.activeDefs(agent).length, 1)

  h.states.get(agent.session).preset = 'minimal'
  h.controller.sync(agent)
  assert.equal(h.activeDefs(agent).length, 0, 'unsupported preset never receives the override')

  h.states.get(agent.session).preset = 'cordis'
  h.controller.sync(agent)
  assert.equal(h.activeDefs(agent).length, 1)

  const other = h.addAgent('b', 'minimal', true, 'alpha')
  h.controller.sync(other)
  assert.equal(h.activeDefs(other).length, 0)

  h.controller.dispose()
  assert.equal(h.activeDefs(agent).length, 0)
  assert.equal(h.activeDefs(other).length, 0)
})

function createFakePluginHost() {
  const effects = []
  const listeners = new Map()
  const agents = []
  const sections = []
  const host = {
    projectionDef: null,
    commandDef: null,
    projectionDisposed: false,
  }

  const ctx = {
    logger: () => ({ warn() {} }),
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') effects.push(cleanup)
    },
    sessionProjections: {
      async register(def) {
        host.projectionDef = def
        return {
          stateOf(session) {
            let state = def.init(session.header)
            for (const event of session.events) state = def.apply(state, event)
            return state
          },
          async dispose() {
            host.projectionDisposed = true
          },
        }
      },
    },
    commands: {
      register(def) {
        host.commandDef = def
        return () => {}
      },
    },
    systemPrompt: { getSectionOrder: () => 0 },
    agents: {
      list: () => [...agents],
      get: (id) => agents.find((agent) => agent.id === id),
    },
    on(event, fn) {
      const list = listeners.get(event) ?? []
      list.push(fn)
      listeners.set(event, list)
    },
  }

  host.ctx = ctx
  host.addAgent = (id, preset) => {
    const session = { id, header: { agentPreset: preset }, events: [] }
    const agent = {
      id,
      session,
      ctx: {
        systemPrompt: {
          section(def) {
            const entry = { agent, def, disposed: false }
            sections.push(entry)
            return () => {
              entry.disposed = true
            }
          },
        },
      },
    }
    agents.push(agent)
    return agent
  }
  host.activeDefs = (agent) => sections.filter((entry) => entry.agent === agent && !entry.disposed).map((entry) => entry.def)
  host.emit = (event, ...args) => {
    for (const fn of listeners.get(event) ?? []) fn(...args)
  }
  host.append = (agent, event) => {
    agent.session.events.push(event)
    host.emit('session/event', agent.session, event)
  }
  host.runCommand = (agent, commandId, rawInput, kind = 'success') => {
    host.append(agent, { type: 'command/run', data: { commandId, name: COMMAND_NAME, args: ` ${rawInput}` } })
    host.append(agent, { type: 'command/done', data: { commandId, kind } })
  }
  host.cleanup = async () => {
    for (const cleanup of effects.reverse()) await cleanup()
  }
  return host
}

test('plugin apply wires commands, projection, agent lifecycle and cleanup', async (t) => {
  const dir = makeTempDir(t)
  writePersona(dir, 'default.md', { id: 'default', name: 'Default', body: 'default body' })
  writePersona(dir, 'alpha.md', { id: 'alpha', name: 'Alpha', body: 'alpha body' })
  writePersona(dir, 'beta.md', { id: 'beta', name: 'Beta', body: 'beta body' })

  const host = createFakePluginHost()
  const existing = host.addAgent('s1', 'standard')
  await apply(host.ctx, { personaDir: dir })

  assert.equal(host.projectionDef.key, PROJECTION_KEY)
  assert.equal(host.projectionDef.stateVersion, STATE_VERSION)
  assert.equal(host.commandDef.name, COMMAND_NAME)
  assert.equal(host.commandDef.handler({ rawInput: 'on missing' }).kind, 'error')
  assert.equal(host.commandDef.handler({ rawInput: 'on alpha' }).kind, 'success')
  assert.equal(host.commandDef.handler({ rawInput: 'bad' }).kind, 'error')
  assert.equal(host.activeDefs(existing).length, 1)
  assert.equal(host.activeDefs(existing)[0].text({ session: existing.session }), 'default body')

  host.runCommand(existing, 'c1', 'on alpha')
  assert.equal(host.activeDefs(existing).length, 1)
  assert.equal(host.activeDefs(existing)[0].text({ session: existing.session }), 'alpha body')

  host.runCommand(existing, 'c2', 'select beta')
  assert.equal(host.activeDefs(existing).length, 1)
  assert.equal(host.activeDefs(existing)[0].text({ session: existing.session }), 'beta body')

  host.runCommand(existing, 'c3', 'off')
  assert.equal(host.activeDefs(existing).length, 0)

  host.runCommand(existing, 'c4', 'on alpha', 'error')
  assert.equal(host.activeDefs(existing).length, 0, 'failed command does not enable the override')

  host.runCommand(existing, 'c5', 'on alpha')
  assert.equal(host.activeDefs(existing).length, 1)
  host.append(existing, { type: 'agent-preset/selected', data: { agentPreset: 'minimal' } })
  assert.equal(host.activeDefs(existing).length, 0, 'switching to an unsupported preset releases the override')
  host.append(existing, { type: 'agent-preset/selected', data: { agentPreset: 'ptc' } })
  assert.equal(host.activeDefs(existing).length, 1)

  const created = host.addAgent('s2', 'cordis')
  host.emit('agent/created', { agent: created })
  assert.equal(host.activeDefs(created).length, 1, 'new agent starts enabled with the default persona')
  assert.equal(host.activeDefs(created)[0].text({ session: created.session }), 'default body')
  host.runCommand(created, 'c6', 'on alpha')
  assert.equal(host.activeDefs(created).length, 1)
  assert.equal(host.activeDefs(created)[0].text({ session: created.session }), 'alpha body')

  host.emit('agent/disposed', { agent: created })
  assert.equal(host.activeDefs(created).length, 0)

  await host.cleanup()
  assert.equal(host.activeDefs(existing).length, 0)
  assert.equal(host.projectionDisposed, true)
})

test('plugin apply reconciles active overrides when persona files change on disk', async (t) => {
  const dir = makeTempDir(t)
  writePersona(dir, 'alpha.md', { id: 'alpha', name: 'Alpha', body: 'alpha first body' })

  const host = createFakePluginHost()
  const agent = host.addAgent('s1', 'standard')
  await apply(host.ctx, { personaDir: dir })

  host.runCommand(agent, 'c1', 'on alpha')
  assert.equal(host.activeDefs(agent).length, 1)

  fs.rmSync(path.join(dir, 'alpha.md'))
  const removeDeadline = Date.now() + 3000
  while (host.activeDefs(agent).length > 0 && Date.now() < removeDeadline) {
    await delay(60)
  }
  assert.equal(host.activeDefs(agent).length, 0, 'removing the selected file releases the override')

  writePersona(dir, 'alpha.md', { id: 'alpha', name: 'Alpha', body: 'alpha second body' })
  const addDeadline = Date.now() + 3000
  while (host.activeDefs(agent).length === 0 && Date.now() < addDeadline) {
    await delay(60)
  }
  assert.equal(host.activeDefs(agent).length, 1, 're-adding the selected file restores the override')
  assert.equal(host.activeDefs(agent)[0].text({ session: agent.session }), 'alpha second body')

  await host.cleanup()
  assert.equal(host.activeDefs(agent).length, 0)
})
