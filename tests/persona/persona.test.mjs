import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PersonaCatalog } from '../../components/persona/catalog.js'
import {
  formatUserPersonaMarkdown,
  normalizePersonaDraft,
  parsePersonaMarkdown,
  parseUserPersonaMarkdown,
} from '../../components/persona/document.js'
import { createPersonaHttpHandler } from '../../components/persona/http.js'
import { PersonaOperations } from '../../components/persona/operations.js'
import { apply } from '../../components/persona/plugin.js'
import { createPersonaOverrideController } from '../../components/persona/runtime.js'
import { createPersonaProjection, parsePersonaCommandArgs } from '../../components/persona/state.js'
import { UserPersonaStore } from '../../components/persona/store.js'
import { invokeJson } from '../helpers/http.mjs'

const tempRoot = fileURLToPath(new URL('../../.local/temp/', import.meta.url))
fs.mkdirSync(tempRoot, { recursive: true })

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(tempRoot, 'persona-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function authorMarkdown({ id, name, description = '', body }) {
  return `---\n${id ? `id: ${id}\n` : ''}name: ${name}\n${description ? `description: ${description}\n` : ''}---\n${body}\n`
}

function writeAuthorPersona(dir, fileName, persona) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, fileName), authorMarkdown(persona), 'utf8')
}

function writeUserPersona(dir, { id, name, description = '', body }) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${id}.md`), formatUserPersonaMarkdown({ id, name, description, body }), 'utf8')
}

test('author documents normalize line endings, preserve placeholders and default to the filename', () => {
  const source = '---\r\n# comment\r\nid: "cat-persona"\r\nname: \'Cat\'\r\ndescription: Test: doc\r\n---\r\n\r\n你是猫娘，保留 {{model}} 与 {{custom}} 原样。\r\n第二行。\r\n'
  const doc = parsePersonaMarkdown(source, 'cat.md')
  assert.equal(doc.id, 'cat-persona')
  assert.equal(doc.name, 'Cat')
  assert.equal(doc.description, 'Test: doc')
  assert.equal(doc.body, '你是猫娘，保留 {{model}} 与 {{custom}} 原样。\n第二行。')
  assert.equal(parsePersonaMarkdown('---\nname: File Fallback\n---\nBody text\n', 'my-role.md').id, 'my-role')
})

test('user documents escape quoted metadata and reject invalid versioned input for the right reason', () => {
  const formatted = formatUserPersonaMarkdown({
    id: 'quoted-role',
    name: 'Name: "quoted"',
    description: 'A description with \\ and "quotes"',
    body: 'Keep {{variables}} literal.\nSecond line.',
  })
  assert.match(formatted, /^schema_version: 1$/m)
  const roundTrip = parseUserPersonaMarkdown(formatted, path.join('somewhere', 'quoted-role.md'))
  assert.equal(roundTrip.name, 'Name: "quoted"')
  assert.equal(roundTrip.description, 'A description with \\ and "quotes"')
  assert.equal(roundTrip.body, 'Keep {{variables}} literal.\nSecond line.')

  const invalidCases = [
    ['---\nid: ok\nname: Ok\n---\nbody', 'ok.md', /requires frontmatter 'schema_version: 1'/],
    ['---\nschema_version: 2\nid: ok\nname: Ok\n---\nbody', 'ok.md', /unsupported persona schema_version '2'/],
    ['---\nschema_version: 1\nid: ok\nname: Ok\nstyle: extra\n---\nbody', 'ok.md', /unsupported user persona field 'style'/],
    ['---\nschema_version: 1\nname: Ok\n---\nbody', 'ok.md', /requires an explicit 'id'/],
    [formatted, 'other.md', /must match its file name 'quoted-role\.md'/],
    [formatted, 'quoted-role.MD', /must match its file name 'quoted-role\.md'/],
    ['---\nschema_version: 1\nid: Bad_ID\nname: Ok\n---\nbody', 'Bad_ID.md', /frontmatter 'id' must match/],
    ['---\nschema_version: 1\nid: ok\n---\nbody', 'ok.md', /frontmatter 'name' must be a non-empty string/],
    ['---\nschema_version: 1\nid: ok\nname: Ok\n---\n   \n', 'ok.md', /persona body must be non-empty/],
  ]
  for (const [input, fileName, error] of invalidCases) {
    assert.throws(() => parseUserPersonaMarkdown(input, fileName), error, fileName)
  }
  assert.throws(() => normalizePersonaDraft({ id: '../escape', name: 'Ok', body: 'body' }), /Persona id/)
})

test('escaped line breaks round-trip through user persona metadata', () => {
  const name = `Line one
Line two`
  const description = `First line
Second line`
  const source = formatUserPersonaMarkdown({
    id: 'escaped-role',
    name,
    description,
    body: 'body',
  })
  const parsed = parseUserPersonaMarkdown(source, path.join('somewhere', 'escaped-role.md'))
  const rewritten = formatUserPersonaMarkdown(parsed)
  assert.equal(parsed.name, name)
  assert.equal(parsed.description, description)
  assert.equal(rewritten, source)
})

test('catalog publishes valid documents by source priority and stops refreshing after close', async (t) => {
  const bundledDir = makeTempDir(t)
  const importedDir = makeTempDir(t)
  const userDir = makeTempDir(t)

  writeAuthorPersona(bundledDir, 'default.md', { id: 'default', name: 'Builtin Default', body: 'builtin body' })
  writeAuthorPersona(bundledDir, 'shared.md', { id: 'shared', name: 'Builtin Shared', body: 'builtin shared' })
  writeAuthorPersona(importedDir, 'shared.md', { id: 'shared', name: 'Imported Shared', body: 'imported shared' })
  writeAuthorPersona(importedDir, 'alpha.md', { id: 'alpha', name: 'Imported Alpha', body: 'imported alpha' })
  writeUserPersona(userDir, { id: 'shared', name: 'User Shared', body: 'user shared' })
  fs.writeFileSync(path.join(userDir, 'broken.md'), 'not a persona', 'utf8')
  fs.writeFileSync(path.join(importedDir, 'broken.md'), 'not a persona', 'utf8')

  const warnings = []
  const logger = { warn: (...args) => warnings.push(args.join(' ')) }
  const catalog = new PersonaCatalog({
    sources: [
      { origin: 'user', dir: userDir, format: 'user' },
      { origin: 'bundled', dir: bundledDir, format: 'author' },
      { origin: 'imported', dir: importedDir, format: 'author' },
    ],
    logger,
  })
  t.after(() => catalog.close())
  catalog.load()
  assert.deepEqual(catalog.getSnapshot().items.map(item => [item.id, item.origin]), [
    ['alpha', 'imported'], ['default', 'bundled'], ['shared', 'user'],
  ])
  for (const dir of [userDir, importedDir]) {
    const invalidPath = path.join(dir, 'broken.md')
    assert.equal(warnings.some(message => message.includes(invalidPath)), true, invalidPath)
  }
  const automatic = catalog.resolve(null)
  assert.equal(automatic.doc.body, 'builtin body')
  assert.equal(automatic.missingPersonaId, null)
  const explicit = catalog.resolve('shared')
  assert.equal(explicit.doc.body, 'user shared')
  assert.equal(explicit.missingPersonaId, null)
  const missing = catalog.resolve('vanished')
  assert.equal(missing.doc.body, 'builtin body')
  assert.equal(missing.missingPersonaId, 'vanished')

  const changed = Promise.withResolvers()
  const timeout = setTimeout(() => changed.reject(new Error('No catalog change after file deletion')), 5000)
  t.after(() => clearTimeout(timeout))
  catalog.subscribe(changed.resolve)
  catalog.start()
  fs.unlinkSync(path.join(userDir, 'shared.md'))
  const snapshot = await changed.promise
  assert.deepEqual(snapshot.items.find(item => item.id === 'shared'), {
    id: 'shared', name: 'Imported Shared', description: '', origin: 'imported',
  })
  assert.equal(catalog.get('shared').body, 'imported shared')

  catalog.close()
  writeUserPersona(userDir, { id: 'late-role', name: 'Late', body: 'late body' })
  assert.equal(catalog.load(), false)
  assert.equal(catalog.get('late-role'), undefined)
})

function createLibrary(t) {
  const bundledDir = makeTempDir(t)
  const userDir = makeTempDir(t)
  writeAuthorPersona(bundledDir, 'default.md', { id: 'default', name: 'Default', body: 'bundled default' })

  const store = new UserPersonaStore({ dir: userDir })
  const catalog = new PersonaCatalog({
    sources: [
      { origin: 'bundled', dir: bundledDir, format: 'author' },
      { origin: 'user', dir: userDir, format: 'user' },
    ],
  })
  catalog.load()
  const operations = new PersonaOperations({ store, catalog })
  return { userDir, bundledDir, catalog, operations }
}

test('only the first concurrent save with the current revision can commit', async (t) => {
  const { operations, catalog, userDir } = createLibrary(t)
  const draft = { id: 'alpha', name: 'Alpha', body: 'initial' }
  const created = await operations.saveDocument(draft, null)
  assert.equal(catalog.get('alpha').body, 'initial')
  assert.deepEqual(await operations.readDocument('alpha'), created)
  const first = operations.saveDocument({ ...draft, body: 'first' }, created.revision)
  const stale = operations.saveDocument({ ...draft, body: 'second' }, created.revision)
  const [saved] = await Promise.all([first, assert.rejects(stale, { code: 'conflict' })])
  assert.notEqual(saved.revision, created.revision)
  assert.equal(saved.body, 'first')
  assert.deepEqual(await operations.readDocument('alpha'), saved)
  assert.deepEqual(fs.readdirSync(userDir), ['alpha.md'])
})

test('external edits and malformed user files survive conflicting saves', async (t) => {
  const { operations, userDir, catalog } = createLibrary(t)
  const draft = { id: 'alpha', name: 'Alpha', body: 'initial' }
  const saved = await operations.saveDocument(draft, null)
  writeUserPersona(userDir, { ...draft, body: 'edited outside' })
  await assert.rejects(operations.saveDocument(draft, saved.revision), { code: 'conflict' })
  assert.equal((await operations.readDocument('alpha')).body, 'edited outside')

  fs.writeFileSync(path.join(userDir, 'broken.md'), 'user content that is not valid', 'utf8')
  const revisionBeforeBrokenSave = catalog.getSnapshot().revision
  await assert.rejects(
    operations.saveDocument({ id: 'broken', name: 'Broken', body: 'new body' }, null),
    { code: 'conflict' },
  )
  assert.equal(fs.readFileSync(path.join(userDir, 'broken.md'), 'utf8'), 'user content that is not valid')
  assert.equal(catalog.getSnapshot().revision, revisionBeforeBrokenSave)
  await assert.rejects(operations.saveDocument({ ...draft, body: '   ' }, null), { code: 'invalid' })
})

test('deleting a user override reveals the bundled document and leaves copies independent', async (t) => {
  const { operations, catalog, userDir, bundledDir } = createLibrary(t)
  const builtin = await operations.readDocument('default')
  assert.equal(builtin.origin, 'bundled')
  assert.equal(builtin.revision, null)
  assert.equal(builtin.body, 'bundled default')

  const override = await operations.saveDocument({ id: 'default', name: 'My Default', body: 'user default' }, null)
  assert.equal(override.origin, 'user')
  assert.equal(catalog.get('default').origin, 'user')
  assert.equal(catalog.resolve(null).doc.body, 'user default')

  const copied = await operations.saveDocument({ ...builtin, id: 'copy-of-default' }, null)
  assert.equal(copied.body, builtin.body)
  await assert.rejects(operations.deleteDocument('default', copied.revision), { code: 'conflict' })
  assert.deepEqual(await operations.readDocument('default'), override)
  assert.deepEqual(await operations.deleteDocument('default', override.revision), { id: 'default' })
  assert.equal(fs.existsSync(path.join(userDir, 'default.md')), false)
  assert.equal(catalog.get('default').origin, 'bundled', 'deleting the override exposes the bundled default again')
  assert.equal(catalog.resolve(null).doc.body, 'bundled default')
  assert.deepEqual(await operations.listPersonas(), [
    { id: 'copy-of-default', name: 'Default', description: '', origin: 'user' },
    { id: 'default', name: 'Default', description: '', origin: 'bundled' },
  ])
  await assert.rejects(operations.deleteDocument('default', override.revision), { code: 'conflict' })
  await assert.rejects(operations.deleteDocument('../escape', override.revision), { code: 'invalid' })
  await assert.rejects(operations.deleteDocument('copy-of-default', null), { code: 'invalid' })
  assert.deepEqual(await operations.deleteDocument('copy-of-default', copied.revision), { id: 'copy-of-default' })
  assert.equal(catalog.get('copy-of-default'), undefined)
  assert.deepEqual(fs.readdirSync(userDir), [])
  assert.equal(fs.existsSync(path.join(bundledDir, 'copy-of-default.md')), false)
})

test('persona requests reject unauthorized writes, unknown actions, extra paths and invalid ids', async (t) => {
  const { operations, userDir } = createLibrary(t)
  const handler = createPersonaHttpHandler({ operations })
  const draft = { id: 'alpha', name: 'Alpha', description: '', body: 'alpha body' }
  const save = { action: 'save', draft, expectedRevision: null }
  const invalidRequests = [
    [save, 'guest', 403, 'denied'],
    [{ action: 'rename', id: 'alpha' }, 'owner', 400, 'request'],
    [{ ...save, path: 'custom.md' }, 'owner', 400, 'request'],
    [{ ...save, draft: { ...draft, id: '../escape' } }, 'owner', 400, 'invalid'],
  ]
  for (const [body, kind, status, code] of invalidRequests) {
    const response = await invokeJson(handler, { body: JSON.stringify(body), peer: { principal: { kind } } })
    assert.equal(response.status, status, code)
    assert.equal(response.payload.ok, false)
    assert.equal(response.payload.error.code, code)
  }
  assert.deepEqual(fs.readdirSync(userDir), [])
})

test('persona requests accept exactly 1 MiB but reject an extra byte', async (t) => {
  const { operations } = createLibrary(t)
  const handler = createPersonaHttpHandler({ operations })
  const body = JSON.stringify({ action: 'list' }).padEnd(1024 * 1024)
  const accepted = await invokeJson(handler, { body })
  assert.equal(accepted.status, 200)
  assert.deepEqual(accepted.payload.result, [
    { id: 'default', name: 'Default', description: '', origin: 'bundled' },
  ])
  const oversized = await invokeJson(handler, { body: body + ' ' })
  assert.equal(oversized.status, 413)
  assert.equal(oversized.payload.error.code, 'payload-too-large')
})

test('persona commands trim arguments and reject malformed usage and ids', () => {
  assert.deepEqual(parsePersonaCommandArgs('  on  '), { action: 'on' })
  assert.deepEqual(parsePersonaCommandArgs(' on alpha-1 '), { action: 'on', personaId: 'alpha-1' })
  assert.deepEqual(parsePersonaCommandArgs('off'), { action: 'off' })
  assert.deepEqual(parsePersonaCommandArgs('select beta'), { action: 'select', personaId: 'beta' })
  assert.throws(() => parsePersonaCommandArgs('unknown'), /Usage: \/coreutils-persona/)
  assert.throws(() => parsePersonaCommandArgs('on Bad_ID'), /Invalid persona id/)
})

function commandRun(commandId, args) {
  return { type: 'command/run', data: { commandId, name: 'coreutils-persona', args } }
}

function commandDone(commandId, kind = 'success') {
  return { type: 'command/done', data: { commandId, kind } }
}

test('projection resumes pending commands by id and exposes only committed selection on the wire', () => {
  const projection = createPersonaProjection()
  const state = projection.init({ agentPreset: 'minimal' })
  const pending = projection.apply(state, commandRun('a', ' on alpha-1'))
  const concurrent = projection.apply(pending, commandRun('b', ' select beta-2'))
  const checkpoint = projection.stateSchema.parse(JSON.parse(JSON.stringify(concurrent)))
  assert.deepEqual(projection.wire.view(checkpoint), {
    preset: 'minimal',
    supported: false,
    enabled: true,
    selectedPersonaId: null,
  })

  const committed = projection.apply(checkpoint, commandDone('b'))
  const failed = projection.apply(committed, commandDone('a', 'error'))
  const replayed = projection.apply(failed, commandDone('a'))
  const supported = projection.apply(replayed, { type: 'agent-preset/selected', data: { agentPreset: 'ptc' } })
  assert.deepEqual(supported, { preset: 'ptc', enabled: true, selectedPersonaId: 'beta-2', pending: {} })
  const view = projection.wire.view(supported)
  assert.deepEqual(view, { preset: 'ptc', supported: true, enabled: true, selectedPersonaId: 'beta-2' })
  assert.deepEqual(projection.wire.viewSchema.parse(view), view)
})

function createFakePluginHost({ withWebServer = false, withSubagents = false } = {}) {
  const effects = []
  const listeners = new Map()
  const projectionListeners = new Set()
  const owners = new Map()
  const agents = []
  const sections = []
  const routes = []
  const host = {
    projectionDef: null,
    commandDef: null,
    projectionDisposed: false,
  }

  const ctx = {
    logger: () => ({ warn() {} }),
    get: (key) => ctx[key],
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') effects.push(cleanup)
    },
    sessionProjections: {
      onChanged(listener) {
        projectionListeners.add(listener)
        return () => projectionListeners.delete(listener)
      },
      async register(def) {
        host.projectionDef = def
        host.projectionDisposed = false
        return {
          stateOf: host.stateOf,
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
    systemPrompt: { getSectionOrder: name => name === 'DEPLOYMENT_PERSONA_PREFIX' ? 42 : 0 },
    agents: {
      list: () => [...agents],
      get: (id) => agents.find((agent) => agent.id === id),
    },
    on(event, fn) {
      const list = listeners.get(event) ?? []
      list.push(fn)
      listeners.set(event, list)
    },
    inject(deps, callback) {
      if (!deps.includes('webServer') || !host.webServer) return
      callback({ effect: ctx.effect, webServer: host.webServer })
    },
  }

  host.ctx = ctx
  host.routes = routes
  if (withSubagents) {
    ctx.subagents = {
      rootOf(agent) {
        if (agent.session.header.origin !== 'subagent') return agent
        if (!owners.has(agent)) {
          throw Object.assign(new Error('Child is not published'), { code: 'UNAUTHORIZED' })
        }
        return owners.get(agent)
      },
    }
  }
  if (withWebServer) {
    host.webServer = {
      register(route) {
        routes.push(route)
        return () => {
          route.disposed = true
        }
      },
    }
  }
  host.addAgent = (id, preset, { origin, parentSession, events = [] } = {}) => {
    const session = { id, header: { agentPreset: preset, origin, parentSession }, events: [...events] }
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
    host.emit('agent/created', { agent })
    return agent
  }
  host.publish = (child, root) => {
    owners.set(child, root)
    host.emit('subagent/start', { id: child.id, local: true, parentSessionId: child.session.header.parentSession })
  }
  host.disposeAgent = (agent) => {
    agents.splice(agents.indexOf(agent), 1)
    owners.delete(agent)
    host.emit('agent/disposed', { agent })
  }
  host.stateOf = (session) => {
    let state = host.projectionDef.init(session.header)
    for (const event of session.events) state = host.projectionDef.apply(state, event)
    return state
  }
  host.activeDefs = (agent) => sections.filter((entry) => entry.agent === agent && !entry.disposed).map((entry) => entry.def)
  host.prompts = (agent) => host.activeDefs(agent).map(def => def.text())
  host.emit = (event, ...args) => {
    for (const fn of listeners.get(event) ?? []) fn(...args)
  }
  host.append = (agent, event) => {
    agent.session.events.push(event)
    for (const listener of projectionListeners) {
      const view = host.projectionDef.wire.view(host.stateOf(agent.session))
      listener(agent.session, host.projectionDef.key, view, agent.session.events.length - 1)
    }
  }
  host.runCommand = (agent, rawInput) => {
    const commandId = String(agent.session.events.length)
    host.append(agent, commandRun(commandId, ` ${rawInput}`))
    const result = host.commandDef.handler({ agent, rawInput })
    host.append(agent, commandDone(commandId, result.kind))
    return result
  }
  host.cleanup = async () => {
    listeners.clear()
    for (const cleanup of effects.splice(0).reverse()) await cleanup()
    assert.equal(projectionListeners.size, 0)
  }
  return host
}

function createTreeFixture(t, options = { withSubagents: true }) {
  const home = fs.mkdtempSync(path.join(tempRoot, 'persona-home-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const host = createFakePluginHost(options)
  t.after(async () => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await host.cleanup()
    fs.rmSync(home, { recursive: true, force: true })
  })

  const personaDir = path.join(home, 'imports')
  writeAuthorPersona(personaDir, 'alpha.md', { id: 'alpha', name: 'Alpha', body: 'alpha body' })
  writeAuthorPersona(personaDir, 'beta.md', { id: 'beta', name: 'Beta', body: 'beta body' })
  return { host, personaDir, userDir: path.join(home, 'data', 'dsh-meteo-plugin-kit', 'personas') }
}

test('a missing selection releases both prompt sections without a default and recovers on restoration', async (t) => {
  const dir = makeTempDir(t)
  const catalog = new PersonaCatalog({ sources: [{ origin: 'user', dir, format: 'user' }] })
  const selected = { id: 'alpha', name: 'Alpha', body: 'Keep {{literal}}' }
  writeUserPersona(dir, selected)
  writeUserPersona(dir, { id: 'default', name: 'Default', body: 'Fallback' })
  catalog.load()

  const host = createFakePluginHost()
  const projection = await host.ctx.sessionProjections.register(createPersonaProjection())
  const root = host.addAgent('root', 'ptc', { events: [commandRun('a', 'on alpha'), commandDone('a')] })
  const child = host.addAgent('child', 'ptc')
  const controller = createPersonaOverrideController({
    systemPrompt: host.ctx.systemPrompt,
    readState: projection.stateOf,
    resolvePersona: id => catalog.resolve(id),
  })
  catalog.subscribe(controller.syncAll)
  controller.bind(root, root)
  controller.bind(child, root)
  const [section] = host.activeDefs(child)
  assert.equal(section.name, 'deployment:persona-prefix')
  assert.equal(section.order, 42)
  assert.equal(section.interpolate, false)
  assert.deepEqual(host.prompts(child), ['Keep {{literal}}'])

  fs.unlinkSync(path.join(dir, 'alpha.md'))
  catalog.load()
  assert.deepEqual(host.prompts(child), ['Fallback'])
  fs.unlinkSync(path.join(dir, 'default.md'))
  catalog.load()
  assert.deepEqual(host.prompts(root), [])
  assert.deepEqual(host.prompts(child), [])

  writeUserPersona(dir, { ...selected, body: 'Restored' })
  catalog.load()
  assert.deepEqual(host.prompts(root), ['Restored'])
  assert.deepEqual(host.prompts(child), ['Restored'])
  controller.dispose()
  catalog.close()
})

test('local spawn and fork use the live root selection from their first published step', async (t) => {
  const { host, personaDir } = createTreeFixture(t)
  await apply(host.ctx, { personaDir })
  const root = host.addAgent('root', 'ptc')
  host.runCommand(root, 'on beta')
  const prefix = [...root.session.events]
  host.runCommand(root, 'select alpha')

  const child = host.addAgent('spawn', 'ptc', { origin: 'subagent', parentSession: root.id })
  const fork = host.addAgent('fork', 'ptc', { origin: 'subagent', parentSession: root.id, events: prefix })
  for (const agent of [child, fork]) {
    assert.deepEqual(host.prompts(agent), [], 'no child-local override before publication')
    host.publish(agent, root)
    assert.deepEqual(host.prompts(agent), ['alpha body'])
  }
  assert.deepEqual(child.session.events, [])
  const childCommand = host.runCommand(child, 'off')
  assert.equal(childCommand.kind, 'error')
  assert.match(childCommand.text, /root session/)
  const failed = host.runCommand(root, 'select missing')
  assert.deepEqual(failed, { kind: 'error', text: 'Persona file not found: missing' })
  assert.deepEqual(host.prompts(child), ['alpha body'])
  host.runCommand(root, 'select beta')
  assert.deepEqual(host.prompts(child), ['beta body'])
  assert.deepEqual(host.prompts(fork), ['beta body'])

  host.runCommand(root, 'off')
  const late = host.addAgent('late', 'ptc', { origin: 'subagent', parentSession: root.id })
  host.publish(late, root)
  const tree = [root, child, fork, late]
  for (const agent of tree) assert.deepEqual(host.prompts(agent), [])
  host.runCommand(root, 'on')
  for (const agent of tree) assert.deepEqual(host.prompts(agent), ['beta body'])
  assert.deepEqual(fork.session.events, prefix)
  assert.equal(host.stateOf(fork.session).selectedPersonaId, 'beta')
})

test('nested agents follow the runtime root without crossing ordinary forks or other trees', async (t) => {
  const { host, personaDir } = createTreeFixture(t)
  await apply(host.ctx, { personaDir })
  const root = host.addAgent('root', 'ptc')
  host.runCommand(root, 'on alpha')
  const ordinaryFork = host.addAgent('ordinary', 'ptc', { parentSession: root.id, events: root.session.events })
  const otherRoot = host.addAgent('other', 'ptc')
  host.runCommand(otherRoot, 'on beta')
  const otherChild = host.addAgent('other-child', 'ptc', { origin: 'subagent', parentSession: otherRoot.id })
  host.publish(otherChild, otherRoot)

  const parent = host.addAgent('parent', 'ptc', { origin: 'subagent', parentSession: root.id })
  host.publish(parent, root)
  host.disposeAgent(parent)
  const nested = host.addAgent('nested', 'ptc', { origin: 'subagent', parentSession: parent.id })
  host.publish(nested, root)
  assert.deepEqual(host.prompts(nested), ['alpha body'])
  host.runCommand(root, 'off')
  assert.deepEqual(host.prompts(nested), [])
  assert.deepEqual(host.prompts(ordinaryFork), ['alpha body'])
  assert.deepEqual(host.prompts(otherRoot), ['beta body'])
  assert.deepEqual(host.prompts(otherChild), ['beta body'])
  host.runCommand(root, 'on beta')
  assert.deepEqual(host.prompts(nested), ['beta body'])
  assert.deepEqual(host.prompts(parent), [])
  assert.deepEqual(host.prompts(ordinaryFork), ['alpha body'])
})

test('preset support is evaluated on the target, independently of the root preset', async (t) => {
  const { host, personaDir } = createTreeFixture(t)
  await apply(host.ctx, { personaDir })
  const root = host.addAgent('root', 'ptc')
  host.runCommand(root, 'on alpha')
  const child = host.addAgent('child', 'minimal', { origin: 'subagent', parentSession: root.id })
  host.publish(child, root)
  assert.deepEqual(host.prompts(child), [])
  host.append(child, { type: 'agent-preset/selected', data: { agentPreset: 'ptc' } })
  assert.deepEqual(host.prompts(child), ['alpha body'])
  host.append(root, { type: 'agent-preset/selected', data: { agentPreset: 'minimal' } })
  assert.deepEqual(host.prompts(root), [])
  assert.deepEqual(host.prompts(child), ['alpha body'])
  assert.equal(host.runCommand(root, 'off').kind, 'error')
  for (const agentPreset of ['standard', 'cordis', 'minimal', 'chat']) {
    host.append(child, { type: 'agent-preset/selected', data: { agentPreset } })
    assert.deepEqual(host.prompts(child), [], agentPreset)
    assert.equal(host.projectionDef.wire.view(host.stateOf(child.session)).supported, false)
  }
  host.append(child, { type: 'agent-preset/selected', data: { agentPreset: 'ptc' } })
  assert.deepEqual(host.prompts(child), ['alpha body'])
})

test('reload binds published children, waits for publication and discards cold instances', async (t) => {
  const { host, personaDir } = createTreeFixture(t)
  const root = host.addAgent('root', 'ptc', { events: [commandRun('c1', 'on alpha'), commandDone('c1')] })
  const meta = { origin: 'subagent', parentSession: root.id }
  const child = host.addAgent('child', 'ptc', meta)
  host.publish(child, root)
  const pending = host.addAgent('pending', 'ptc', meta)
  await apply(host.ctx, { personaDir })
  assert.deepEqual(host.prompts(child), ['alpha body'])
  assert.deepEqual(host.prompts(pending), [])
  host.emit('subagent/start', { id: pending.id, parentSessionId: root.id, local: false })
  assert.deepEqual(host.prompts(pending), [])
  host.publish(pending, root)
  assert.deepEqual(host.prompts(pending), ['alpha body'])

  host.disposeAgent(child)
  assert.deepEqual(host.prompts(child), [])
  host.runCommand(root, 'select beta')
  const resumed = host.addAgent(child.id, 'ptc', { ...meta, events: child.session.events })
  host.publish(resumed, root)
  assert.deepEqual(host.prompts(resumed), ['beta body'])
  host.runCommand(root, 'off')
  await host.cleanup()
  await apply(host.ctx, { personaDir })
  assert.deepEqual(host.prompts(resumed), [])
  host.runCommand(root, 'on')
  assert.deepEqual(host.prompts(child), [])
  assert.deepEqual(host.prompts(resumed), ['beta body'])
  assert.deepEqual(host.prompts(pending), ['beta body'])
  await host.cleanup()
  for (const agent of [root, pending, resumed]) assert.deepEqual(host.prompts(agent), [])
})

test('reload does not swallow unrelated ownership errors', async (t) => {
  const { host, personaDir } = createTreeFixture(t)
  host.addAgent('child', 'ptc', { origin: 'subagent', parentSession: 'root' })
  const failure = new Error('Unexpected ownership failure')
  host.ctx.subagents.rootOf = () => { throw failure }
  await assert.rejects(apply(host.ctx, { personaDir }), (error) => error === failure)
})

test('registered owner API maps conflicts, persists overrides and restores the selected import', async (t) => {
  const { host, userDir, personaDir } = createTreeFixture(t, { withWebServer: true })
  const existing = host.addAgent('s1', 'ptc')
  await apply(host.ctx, { personaDir })
  assert.equal(host.routes.length, 1)
  const [route] = host.routes
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, '/meteo-persona/api/document')
  assert.equal(route.auth, 'required')
  assert.equal(host.projectionDef.key, 'coreutilsPersona')
  assert.equal(host.projectionDef.stateVersion, 4)
  assert.equal(host.commandDef.name, 'coreutils-persona')
  assert.deepEqual(fs.readdirSync(userDir), [])
  const post = body => invokeJson(route.handler, { body: JSON.stringify(body) })
  const importedFile = path.join(personaDir, 'alpha.md')
  const original = fs.readFileSync(importedFile, 'utf8')
  host.runCommand(existing, 'on alpha')
  assert.deepEqual(host.prompts(existing), ['alpha body'])

  const draft = { id: 'alpha', name: 'User Alpha', body: 'user alpha body', description: 'override' }
  const created = await post({ action: 'save', draft, expectedRevision: null })
  assert.equal(created.status, 200)
  assert.equal(created.payload.ok, true)
  const { revision } = created.payload.result
  assert.deepEqual(fs.readdirSync(userDir), ['alpha.md'])
  assert.equal(fs.readFileSync(importedFile, 'utf8'), original)
  assert.deepEqual(host.prompts(existing), ['user alpha body'])
  const list = await post({ action: 'list' })
  assert.equal(list.status, 200)
  assert.deepEqual(list.payload.result.find(item => item.id === 'alpha'), {
    id: 'alpha', name: 'User Alpha', description: 'override', origin: 'user',
  })

  for (const action of [
    { action: 'save', draft: { ...draft, body: 'stale' } },
    { action: 'delete', id: 'alpha' },
  ]) {
    const conflict = await post({ ...action, expectedRevision: 'stale' })
    assert.equal(conflict.status, 409)
    assert.equal(conflict.payload.error.code, 'conflict')
  }
  const current = await post({ action: 'read', id: 'alpha' })
  assert.equal(current.status, 200)
  assert.deepEqual(current.payload.result, { ...draft, origin: 'user', revision })

  const deleted = await post({ action: 'delete', id: 'alpha', expectedRevision: revision })
  assert.equal(deleted.status, 200)
  assert.deepEqual(deleted.payload.result, { id: 'alpha' })
  assert.deepEqual(fs.readdirSync(userDir), [])
  assert.deepEqual(host.prompts(existing), ['alpha body'])
  assert.equal(host.stateOf(existing.session).selectedPersonaId, 'alpha')
  const revealed = await post({ action: 'read', id: 'alpha' })
  assert.equal(revealed.status, 200)
  assert.deepEqual(revealed.payload.result, {
    id: 'alpha', name: 'Alpha', body: 'alpha body', description: '', origin: 'imported', revision: null,
  })

  const missing = await post({ action: 'read', id: 'missing' })
  assert.equal(missing.status, 404)
  assert.equal(missing.payload.error.code, 'not-found')
  await host.cleanup()
  assert.deepEqual(host.prompts(existing), [])
  assert.equal(host.projectionDisposed, true)
  assert.equal(route.disposed, true)
})

test('headless activation injects the bundled default and can select user documents', async (t) => {
  const { host, userDir } = createTreeFixture(t, {})
  const agent = host.addAgent('s1', 'ptc')
  const bundledDefault = fs.readFileSync(new URL('../../components/persona/personas/default.md', import.meta.url), 'utf8')
  const defaultBody = parsePersonaMarkdown(bundledDefault).body
  writeUserPersona(userDir, { id: 'custom', name: 'Custom', body: 'Headless persona' })
  await apply(host.ctx)
  assert.deepEqual(host.prompts(agent), [defaultBody])
  const bad = host.runCommand(agent, 'bad')
  assert.equal(bad.kind, 'error')
  assert.match(bad.text, /Usage: \/coreutils-persona/)
  assert.deepEqual(host.prompts(agent), [defaultBody])

  host.runCommand(agent, 'select custom')
  assert.deepEqual(host.prompts(agent), ['Headless persona'])
})

test('bundled English preset is listed and selectable without changing automatic default injection', async (t) => {
  const { host } = createTreeFixture(t, { withWebServer: true })
  const agent = host.addAgent('s1', 'ptc')
  const bundledDefault = fs.readFileSync(new URL('../../components/persona/personas/default.md', import.meta.url), 'utf8')
  const bundledEn = fs.readFileSync(new URL('../../components/persona/personas/default-en.md', import.meta.url), 'utf8')
  const defaultDoc = parsePersonaMarkdown(bundledDefault, 'default.md')
  const enDoc = parsePersonaMarkdown(bundledEn, 'default-en.md')
  assert.equal(defaultDoc.id, 'default')
  assert.equal(enDoc.id, 'default-en')

  await apply(host.ctx)
  assert.deepEqual(host.prompts(agent), [defaultDoc.body])

  const [route] = host.routes
  const list = await invokeJson(route.handler, { body: JSON.stringify({ action: 'list' }) })
  assert.equal(list.status, 200)
  assert.deepEqual(
    list.payload.result.map(item => [item.id, item.origin]),
    [['default', 'bundled'], ['default-en', 'bundled']],
  )

  assert.deepEqual(host.runCommand(agent, 'select default-en'), { kind: 'success' })
  assert.deepEqual(host.prompts(agent), [enDoc.body])
})
