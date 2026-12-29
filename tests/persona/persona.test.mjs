import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { PersonaCatalog } from '../../components/persona/catalog.js'
import {
  PERSONA_FORMAT_VERSION,
  formatUserPersonaMarkdown,
  normalizePersonaDraft,
  parsePersonaMarkdown,
  parseUserPersonaMarkdown,
} from '../../components/persona/document.js'
import {
  PERSONA_API_BODY_LIMIT,
  PERSONA_API_PATH,
  createPersonaHttpHandler,
} from '../../components/persona/http.js'
import { PersonaOperations } from '../../components/persona/operations.js'
import { apply } from '../../components/persona/plugin.js'
import { createPersonaOverrideController } from '../../components/persona/runtime.js'
import {
  COMMAND_NAME,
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
import { UserPersonaStore } from '../../components/persona/store.js'

function makeTempDir(t, prefix = 'persona-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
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

test('document codec preserves raw bodies and validates the versioned user format', () => {
  const source = '---\r\n# comment\r\nid: "cat-persona"\r\nname: \'Cat\'\r\ndescription: Test: doc\r\n---\r\n\r\n你是猫娘，保留 {{model}} 与 {{custom}} 原样。\r\n第二行。\r\n'
  const doc = parsePersonaMarkdown(source, 'cat.md')
  assert.equal(doc.id, 'cat-persona')
  assert.equal(doc.name, 'Cat')
  assert.equal(doc.description, 'Test: doc')
  assert.equal(doc.body, '你是猫娘，保留 {{model}} 与 {{custom}} 原样。\n第二行。')
  assert.equal(Object.isFrozen(doc), true)

  assert.equal(parsePersonaMarkdown('---\nname: File Fallback\n---\nBody text\n', 'my-role.md').id, 'my-role')

  const formatted = formatUserPersonaMarkdown({
    id: 'quoted-role',
    name: 'Name: "quoted"',
    description: 'A description with \\ and "quotes"',
    body: 'Keep {{variables}} literal.\nSecond line.',
  })
  assert.match(formatted, new RegExp(`schema_version: ${PERSONA_FORMAT_VERSION}`))
  const roundTrip = parseUserPersonaMarkdown(formatted, path.join('somewhere', 'quoted-role.md'))
  assert.equal(roundTrip.name, 'Name: "quoted"')
  assert.equal(roundTrip.description, 'A description with \\ and "quotes"')
  assert.equal(roundTrip.body, 'Keep {{variables}} literal.\nSecond line.')

  const invalidCases = [
    ['missing version', '---\nid: ok\nname: Ok\n---\nbody', 'ok.md'],
    ['future version', '---\nschema_version: 2\nid: ok\nname: Ok\n---\nbody', 'ok.md'],
    ['unknown field', '---\nschema_version: 1\nid: ok\nname: Ok\nstyle: extra\n---\nbody', 'ok.md'],
    ['missing explicit id', '---\nschema_version: 1\nname: Ok\n---\nbody', 'ok.md'],
    ['id and file differ', formatted, 'other.md'],
    ['wrong extension', formatted, 'quoted-role.MD'],
    ['bad id', '---\nschema_version: 1\nid: Bad_ID\nname: Ok\n---\nbody', 'bad.md'],
    ['missing name', '---\nschema_version: 1\nid: ok\n---\nbody', 'ok.md'],
    ['empty body', '---\nschema_version: 1\nid: ok\nname: Ok\n---\n   \n', 'ok.md'],
  ]
  for (const [label, input, fileName] of invalidCases) {
    assert.throws(() => parseUserPersonaMarkdown(input, fileName), /\.md/, label)
  }
  assert.throws(() => normalizePersonaDraft({ id: 'ok', name: 'two\nlines', body: 'body' }), /single line/)
  assert.throws(() => normalizePersonaDraft({ id: '../escape', name: 'Ok', body: 'body' }), /Persona id/)
})

test('catalog merges bundled, imported, and user sources with user precedence and live refresh', async (t) => {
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
    debounceMs: 40,
  })
  catalog.load()

  assert.equal(catalog.get('default').origin, 'bundled')
  assert.equal(catalog.get('alpha').origin, 'imported')
  assert.equal(catalog.get('shared').body, 'user shared')
  assert.equal(catalog.get('shared').origin, 'user')
  assert.equal(catalog.getSnapshot().items.length, 3)
  assert.ok(warnings.some((entry) => entry.includes('broken.md')))

  const firstSnapshot = catalog.getSnapshot()
  let notified = 0
  const unsubscribe = catalog.subscribe(() => { notified++ })
  catalog.start()

  writeUserPersona(userDir, { id: 'extra-role', name: 'Extra Role', body: 'extra body' })
  const deadline = Date.now() + 3000
  while (!catalog.get('extra-role') && Date.now() < deadline) {
    await delay(60)
  }

  assert.equal(catalog.get('extra-role').origin, 'user')
  assert.notEqual(catalog.getSnapshot(), firstSnapshot)
  assert.equal(catalog.getSnapshot().items.length, 4)
  assert.ok(notified >= 1)

  unsubscribe()
  catalog.close()
  const revisionAfterClose = catalog.getSnapshot().revision
  writeUserPersona(userDir, { id: 'late-role', name: 'Late', body: 'late body' })
  await delay(150)
  assert.equal(catalog.getSnapshot().revision, revisionAfterClose, 'no reload after close')
})

test('resolution distinguishes automatic, explicit, and missing selections', (t) => {
  const bundledDir = makeTempDir(t)
  const userDir = makeTempDir(t)
  writeAuthorPersona(bundledDir, 'default.md', { id: 'default', name: 'Default', body: 'default body' })
  writeAuthorPersona(bundledDir, 'fallback.md', { id: 'fallback', name: 'Fallback', body: 'fallback body' })
  writeUserPersona(userDir, { id: 'alpha', name: 'Alpha', body: 'alpha body' })

  const catalog = new PersonaCatalog({
    sources: [
      { origin: 'bundled', dir: bundledDir, format: 'author' },
      { origin: 'user', dir: userDir, format: 'user' },
    ],
  })
  catalog.load()

  assert.deepEqual(
    { id: catalog.resolve(null).doc.id, missing: catalog.resolve(null).missingPersonaId },
    { id: 'default', missing: null },
  )
  assert.deepEqual(
    { id: catalog.resolve('alpha').doc.id, missing: catalog.resolve('alpha').missingPersonaId },
    { id: 'alpha', missing: null },
  )
  const absent = catalog.resolve('vanished')
  assert.equal(absent.doc.id, 'default')
  assert.equal(absent.missingPersonaId, 'vanished')
})

test('document operations persist only to the user store and reject stale or unsafe writes', async (t) => {
  const bundledDir = makeTempDir(t)
  const userDir = makeTempDir(t, 'persona-user-')
  writeAuthorPersona(bundledDir, 'default.md', { id: 'default', name: 'Default', body: 'bundled default' })

  const store = new UserPersonaStore({ dir: userDir })
  const catalog = new PersonaCatalog({
    sources: [
      { origin: 'bundled', dir: bundledDir, format: 'author' },
      { origin: 'user', dir: userDir, format: 'user' },
    ],
    logger: { warn() {} },
  })
  catalog.load()
  const operations = new PersonaOperations({ store, catalog })

  const builtin = await operations.readDocument('default')
  assert.equal(builtin.origin, 'bundled')
  assert.equal(builtin.revision, null)
  assert.equal(builtin.body, 'bundled default')

  const created = await operations.saveDocument({ id: 'alpha', name: 'Alpha', body: 'alpha first' }, null)
  assert.equal(created.origin, 'user')
  assert.equal(typeof created.revision, 'string')
  assert.equal(catalog.get('alpha').body, 'alpha first', 'save refreshes the catalog before resolving')
  assert.deepEqual(
    (await operations.listPersonas()).find((item) => item.id === 'alpha'),
    { id: 'alpha', name: 'Alpha', description: '', origin: 'user' },
  )

  const firstRead = await operations.readDocument('alpha')
  assert.equal(firstRead.revision, created.revision)
  const second = await operations.saveDocument({ id: 'alpha', name: 'Alpha', body: 'alpha second' }, created.revision)
  assert.notEqual(second.revision, created.revision)

  await assert.rejects(
    operations.saveDocument({ id: 'alpha', name: 'Alpha', body: 'alpha stale' }, created.revision),
    (error) => error.code === 'conflict',
  )
  assert.equal((await operations.readDocument('alpha')).body, 'alpha second', 'stale write must not reach disk')

  const beforeExternal = await operations.readDocument('alpha')
  fs.writeFileSync(path.join(userDir, 'alpha.md'), formatUserPersonaMarkdown({ id: 'alpha', name: 'Alpha', body: 'edited outside' }), 'utf8')
  await assert.rejects(
    operations.saveDocument({ id: 'alpha', name: 'Alpha', body: 'would overwrite' }, beforeExternal.revision),
    (error) => error.code === 'conflict',
  )
  assert.equal((await operations.readDocument('alpha')).body, 'edited outside')

  fs.writeFileSync(path.join(userDir, 'broken.md'), 'user content that is not valid', 'utf8')
  const revisionBeforeBrokenSave = catalog.getSnapshot().revision
  await assert.rejects(
    operations.saveDocument({ id: 'broken', name: 'Broken', body: 'new body' }, null),
    (error) => error.code === 'conflict',
  )
  assert.equal(fs.readFileSync(path.join(userDir, 'broken.md'), 'utf8'), 'user content that is not valid')
  assert.equal(catalog.getSnapshot().revision, revisionBeforeBrokenSave)

  await assert.rejects(
    operations.saveDocument({ id: 'bad', name: 'Bad', body: '   ' }, null),
    (error) => error.code === 'invalid',
  )
  await assert.rejects(operations.readDocument('missing'), (error) => error.code === 'not-found')

  const override = await operations.saveDocument({ id: 'default', name: 'My Default', body: 'user default' }, null)
  assert.equal(override.origin, 'user')
  assert.equal(catalog.get('default').origin, 'user')
  assert.equal(catalog.resolve(null).doc.body, 'user default')

  const copied = await operations.saveDocument({ ...builtin, id: 'copy-of-default' }, null)
  assert.equal(copied.id, 'copy-of-default')
  assert.equal(copied.origin, 'user')

  await assert.rejects(
    operations.deleteDocument('default', created.revision),
    (error) => error.code === 'conflict',
    'a stale revision cannot delete a user override',
  )
  assert.equal(fs.existsSync(path.join(userDir, 'default.md')), true)
  assert.deepEqual(await operations.deleteDocument('default', override.revision), { id: 'default' })
  assert.equal(fs.existsSync(path.join(userDir, 'default.md')), false)
  assert.equal(catalog.get('default').origin, 'bundled', 'deleting the override exposes the bundled default again')
  assert.equal(catalog.resolve(null).doc.body, 'bundled default')
  assert.deepEqual(
    (await operations.listPersonas()).find((item) => item.id === 'default'),
    { id: 'default', name: 'Default', description: '', origin: 'bundled' },
  )
  await assert.rejects(
    operations.deleteDocument('default', override.revision),
    (error) => error.code === 'conflict',
  )
  await assert.rejects(operations.deleteDocument('../escape', override.revision), (error) => error.code === 'invalid')
  await assert.rejects(operations.deleteDocument('copy-of-default', null), (error) => error.code === 'invalid')
  assert.deepEqual(await operations.deleteDocument('copy-of-default', copied.revision), { id: 'copy-of-default' })
  assert.equal(catalog.get('copy-of-default'), undefined)
  assert.equal((await operations.listPersonas()).some((item) => item.id === 'copy-of-default'), false)

  const files = fs.readdirSync(userDir)
  assert.equal(files.some((name) => name.endsWith('.tmp')), false)
  assert.equal(fs.existsSync(path.join(bundledDir, 'copy-of-default.md')), false)
})

test('persona HTTP handler validates requests and maps document operations', async (t) => {
  const bundledDir = makeTempDir(t)
  const userDir = makeTempDir(t, 'persona-http-')
  writeAuthorPersona(bundledDir, 'default.md', { id: 'default', name: 'Default', body: 'bundled default' })
  const store = new UserPersonaStore({ dir: userDir })
  const catalog = new PersonaCatalog({
    sources: [
      { origin: 'bundled', dir: bundledDir, format: 'author' },
      { origin: 'user', dir: userDir, format: 'user' },
    ],
    logger: { warn() {} },
  })
  catalog.load()
  const operations = new PersonaOperations({ store, catalog })
  const warnings = []
  const handler = createPersonaHttpHandler({ operations, logger: { warn: (...args) => warnings.push(args.join(' ')) } })

  const read = await invokePersonaHttp(handler, { body: JSON.stringify({ action: 'read', id: 'default' }) })
  assert.equal(read.status, 200)
  assert.equal(read.headers['cache-control'], 'no-store')
  assert.equal(read.headers['x-content-type-options'], 'nosniff')
  assert.equal(read.payload.result.origin, 'bundled')
  assert.equal(read.payload.result.revision, null)

  const deniedGuest = await invokePersonaHttp(handler, {
    body: JSON.stringify({ action: 'list' }),
    peer: { principal: { kind: 'guest' } },
  })
  assert.equal(deniedGuest.status, 403)
  assert.equal(deniedGuest.payload.error.code, 'denied')

  const deniedMissingPeer = await invokePersonaHttp(handler, {
    body: JSON.stringify({ action: 'list' }),
    peer: undefined,
  })
  assert.equal(deniedMissingPeer.status, 403)
  assert.equal(deniedMissingPeer.payload.error.code, 'denied')
  const initialList = await invokePersonaHttp(handler, { body: JSON.stringify({ action: 'list' }) })
  assert.equal(initialList.status, 200)
  assert.deepEqual(initialList.payload.result, [
    { id: 'default', name: 'Default', description: '', origin: 'bundled' },
  ])

  const created = await invokePersonaHttp(handler, {
    body: JSON.stringify({
      action: 'save',
      draft: { id: 'alpha', name: 'Alpha', description: 'HTTP saved', body: 'alpha body' },
      expectedRevision: null,
    }),
  })
  assert.equal(created.status, 200)
  const alphaRevision = created.payload.result.revision
  assert.equal(created.payload.result.origin, 'user')
  assert.equal((await operations.readDocument('alpha')).body, 'alpha body')
  const createdList = await invokePersonaHttp(handler, { body: JSON.stringify({ action: 'list' }) })
  assert.equal(createdList.status, 200)
  assert.deepEqual(createdList.payload.result.find((item) => item.id === 'alpha'), {
    id: 'alpha', name: 'Alpha', description: 'HTTP saved', origin: 'user',
  })

  const stale = await invokePersonaHttp(handler, {
    body: JSON.stringify({
      action: 'save',
      draft: { id: 'alpha', name: 'Alpha', description: '', body: 'stale body' },
      expectedRevision: `${alphaRevision}-old`,
    }),
  })
  assert.equal(stale.status, 409)
  assert.equal(stale.payload.error.code, 'conflict')
  assert.equal((await operations.readDocument('alpha')).body, 'alpha body')

  const missing = await invokePersonaHttp(handler, { body: JSON.stringify({ action: 'read', id: 'missing' }) })
  assert.equal(missing.status, 404)
  assert.equal(missing.payload.error.code, 'not-found')

  const badDelete = await invokePersonaHttp(handler, {
    body: JSON.stringify({ action: 'delete', id: 'alpha', expectedRevision: `${alphaRevision}-old` }),
  })
  assert.equal(badDelete.status, 409)
  assert.equal(badDelete.payload.error.code, 'conflict')
  assert.equal(fs.existsSync(path.join(userDir, 'alpha.md')), true)

  const deleted = await invokePersonaHttp(handler, {
    body: JSON.stringify({ action: 'delete', id: 'alpha', expectedRevision: alphaRevision }),
  })
  assert.equal(deleted.status, 200)
  assert.deepEqual(deleted.payload.result, { id: 'alpha' })
  assert.equal(fs.existsSync(path.join(userDir, 'alpha.md')), false)
  assert.equal(catalog.get('alpha'), undefined)
  const deletedList = await invokePersonaHttp(handler, { body: JSON.stringify({ action: 'list' }) })
  assert.equal(deletedList.status, 200)
  assert.equal(deletedList.payload.result.some((item) => item.id === 'alpha'), false)

  const wrongMethod = await invokePersonaHttp(handler, { method: 'GET', body: '' })
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.headers.allow, 'POST')

  const wrongType = await invokePersonaHttp(handler, { contentType: 'text/plain', body: '{}' })
  assert.equal(wrongType.status, 415)

  const malformed = await invokePersonaHttp(handler, { body: '{' })
  assert.equal(malformed.status, 400)
  assert.equal(malformed.payload.error.code, 'request')

  const unknownAction = await invokePersonaHttp(handler, { body: JSON.stringify({ action: 'rename', id: 'alpha' }) })
  assert.equal(unknownAction.status, 400)
  assert.equal(unknownAction.payload.error.code, 'request')

  const oversized = await invokePersonaHttp(handler, {
    body: 'x'.repeat(PERSONA_API_BODY_LIMIT + 1),
  })
  assert.equal(oversized.status, 413)
  assert.equal(oversized.payload.error.code, 'payload-too-large')
  assert.deepEqual(warnings, [])
})

test('command grammar and version-4 projection keep automatic and explicit selection separate', () => {
  assert.deepEqual(parsePersonaCommandArgs('  on  '), { action: 'on' })
  assert.deepEqual(parsePersonaCommandArgs(' on alpha-1 '), { action: 'on', personaId: 'alpha-1' })
  assert.deepEqual(parsePersonaCommandArgs('off'), { action: 'off' })
  assert.deepEqual(parsePersonaCommandArgs('select beta'), { action: 'select', personaId: 'beta' })
  assert.throws(() => parsePersonaCommandArgs('unknown'), /Usage: \/coreutils-persona/)
  assert.throws(() => parsePersonaCommandArgs('on Bad_ID'), /Invalid persona id/)

  let state = initPersonaState({ agentPreset: 'standard' })
  assert.equal(state.enabled, true)
  assert.equal(state.selectedPersonaId, null)

  state = runCommandEvent(state, 'c1', 'on alpha-1')
  assert.equal(state.selectedPersonaId, 'alpha-1')
  state = runCommandEvent(state, 'c2', 'off')
  assert.equal(state.enabled, false)
  assert.equal(state.selectedPersonaId, 'alpha-1')
  state = runCommandEvent(state, 'c3', 'on')
  assert.equal(state.enabled, true)
  assert.equal(state.selectedPersonaId, 'alpha-1', 'bare on restores the explicit selection')

  state = runCommandEvent(state, 'c4', 'select beta-2', 'error')
  assert.equal(state.selectedPersonaId, 'alpha-1', 'failed command must not change selection')
  state = runCommandEvent(state, 'c5', 'select beta-2')
  assert.equal(state.selectedPersonaId, 'beta-2')
  state = applyPersonaState(state, { type: 'agent-preset/selected', data: { agentPreset: 'cordis' } })
  assert.equal(state.preset, 'cordis')
  assert.deepEqual(stateSchema.parse(state), state)

  let replay = initPersonaState({ agentPreset: 'standard' })
  const events = [
    { type: 'command/run', data: { commandId: 'c1', name: COMMAND_NAME, args: ' on alpha-1' } },
    { type: 'command/done', data: { commandId: 'c1', kind: 'success' } },
    { type: 'command/run', data: { commandId: 'c5', name: COMMAND_NAME, args: ' select beta-2' } },
    { type: 'command/done', data: { commandId: 'c5', kind: 'success' } },
    { type: 'agent-preset/selected', data: { agentPreset: 'cordis' } },
  ]
  for (const event of events) replay = applyPersonaState(replay, event)
  assert.deepEqual(replay, state)

  const projection = createPersonaProjection()
  assert.equal(projection.key, PROJECTION_KEY)
  assert.equal(projection.stateVersion, STATE_VERSION)
  assert.equal(projection.wire.summary, false)

  const automatic = projection.wire.view(initPersonaState({ agentPreset: 'minimal' }))
  assert.deepEqual(automatic, {
    preset: 'minimal',
    supported: false,
    enabled: true,
    selectedPersonaId: null,
  })
  assert.deepEqual(viewSchema.parse(automatic), automatic)

  const explicit = projection.wire.view({ ...state, selectedPersonaId: 'ghost', preset: 'standard' })
  assert.deepEqual(explicit, {
    preset: 'standard',
    supported: true,
    enabled: true,
    selectedPersonaId: 'ghost',
  })
  assert.deepEqual(viewSchema.parse(explicit), explicit)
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

  function addAgent(id, preset, enabled = false, selectedPersonaId = null) {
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
    states.set(session, { preset, enabled, selectedPersonaId, pending: {} })
    return agent
  }

  function activeDefs(agent) {
    return registrations.filter((entry) => entry.agent === agent && !entry.disposed).map((entry) => entry.def)
  }

  const resolvePersona = (selectedId) => {
    if (selectedId !== null && personas.has(selectedId)) return { doc: personas.get(selectedId), missingPersonaId: null }
    return {
      doc: personas.get('default'),
      missingPersonaId: selectedId !== null ? selectedId : null,
    }
  }

  const controller = createPersonaOverrideController({
    systemPrompt,
    readState: (session) => states.get(session),
    resolvePersona,
  })

  return { controller, states, personas, addAgent, activeDefs, registrations }
}

test('override controller resolves automatic, explicit, and missing choices through one library rule', () => {
  const h = createSectionHarness()
  const agent = h.addAgent('a', 'standard', true, null)
  h.personas.set('default', { id: 'default', body: 'default {{literal}} body' })
  h.personas.set('alpha', { id: 'alpha', body: 'alpha {{literal}} body' })

  h.controller.bind(agent, agent)
  assert.equal(h.activeDefs(agent).length, 1)
  assert.equal(h.activeDefs(agent)[0].name, PERSONA_SECTION_NAME)
  assert.equal(h.activeDefs(agent)[0].interpolate, false)
  assert.equal(h.activeDefs(agent)[0].text({ session: agent.session }), 'default {{literal}} body')

  h.states.get(agent.session).selectedPersonaId = 'alpha'
  h.controller.syncSession(agent.session)
  assert.equal(h.activeDefs(agent)[0].text({ session: agent.session }), 'alpha {{literal}} body')

  h.personas.set('alpha', { id: 'alpha', body: 'alpha updated body' })
  assert.equal(h.activeDefs(agent)[0].text({ session: agent.session }), 'alpha updated body')

  h.states.get(agent.session).selectedPersonaId = 'vanished'
  h.controller.syncSession(agent.session)
  assert.equal(h.activeDefs(agent).length, 1)
  assert.equal(h.activeDefs(agent)[0].text({ session: agent.session }), 'default {{literal}} body')

  h.states.get(agent.session).enabled = false
  h.controller.syncSession(agent.session)
  assert.equal(h.activeDefs(agent).length, 0)

  h.states.get(agent.session).enabled = true
  h.states.get(agent.session).selectedPersonaId = 'alpha'
  h.controller.syncSession(agent.session)
  assert.equal(h.activeDefs(agent).length, 1)

  h.states.get(agent.session).preset = 'minimal'
  h.controller.syncSession(agent.session)
  assert.equal(h.activeDefs(agent).length, 0)

  h.states.get(agent.session).preset = 'cordis'
  h.controller.syncSession(agent.session)
  assert.equal(h.activeDefs(agent).length, 1)

  h.personas.delete('default')
  h.states.get(agent.session).selectedPersonaId = 'vanished'
  h.controller.syncAll()
  assert.equal(h.activeDefs(agent).length, 0, 'without a default document no replacement text is invented')

  h.personas.set('default', { id: 'default', body: 'default restored' })
  h.states.get(agent.session).selectedPersonaId = 'alpha'
  h.controller.syncAll()
  assert.equal(h.activeDefs(agent).length, 1)
  h.controller.dispose()
  assert.equal(h.activeDefs(agent).length, 0)
})

test('catalog refresh releases and restores child sections without losing the root selection', () => {
  const h = createSectionHarness()
  const root = h.addAgent('root', 'standard', true, 'alpha')
  const child = h.addAgent('child', 'cordis', false, 'beta')
  h.personas.set('default', { body: 'fallback' })
  h.personas.set('alpha', { body: 'first' })
  h.controller.bind(root, root)
  h.controller.bind(child, root)
  const section = h.activeDefs(child)[0]
  assert.equal(section.text(), 'first')
  assert.equal(section.name, PERSONA_SECTION_NAME)
  assert.equal(section.order, 0)
  assert.equal(section.interpolate, false)

  h.personas.set('alpha', { body: 'edited {{literal}}' })
  assert.equal(section.text(), 'edited {{literal}}')
  h.personas.delete('alpha')
  h.controller.syncAll()
  assert.equal(h.activeDefs(child)[0], section)
  assert.equal(section.text(), 'fallback')

  h.personas.delete('default')
  h.controller.syncAll()
  assert.equal(h.activeDefs(root).length, 0)
  assert.equal(h.activeDefs(child).length, 0)
  h.personas.set('alpha', { body: 'restored' })
  h.controller.syncAll()
  assert.equal(h.activeDefs(child)[0].text(), 'restored')
  h.controller.dispose()
  assert.ok(h.registrations.every((entry) => entry.disposed))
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
    inject(deps, callback) {
      if (!deps.includes('webServer') || !host.webServer) return
      callback({
        effect(fn) {
          const cleanup = fn()
          if (typeof cleanup === 'function') effects.push(cleanup)
        },
        webServer: host.webServer,
      })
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
  host.emit = (event, ...args) => {
    for (const fn of listeners.get(event) ?? []) fn(...args)
  }
  host.append = (agent, event) => {
    agent.session.events.push(event)
    for (const listener of projectionListeners) {
      const view = host.projectionDef.wire.view(host.stateOf(agent.session))
      listener(agent.session, PROJECTION_KEY, view, agent.session.events.length - 1)
    }
  }
  host.runCommand = (agent, commandId, rawInput, kind = 'success') => {
    host.append(agent, { type: 'command/run', data: { commandId, name: COMMAND_NAME, args: ` ${rawInput}` } })
    host.append(agent, { type: 'command/done', data: { commandId, kind } })
  }
  host.cleanup = async () => {
    listeners.clear()
    for (const cleanup of effects.splice(0).reverse()) await cleanup()
    assert.equal(projectionListeners.size, 0)
  }
  return host
}

function createTreeFixture(t) {
  const home = makeTempDir(t, 'persona-tree-')
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const host = createFakePluginHost({ withSubagents: true })
  t.after(async () => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await host.cleanup()
  })

  const personaDir = path.join(home, 'imports')
  writeAuthorPersona(personaDir, 'alpha.md', { id: 'alpha', name: 'Alpha', body: 'alpha body' })
  writeAuthorPersona(personaDir, 'beta.md', { id: 'beta', name: 'Beta', body: 'beta body' })
  return { host, personaDir }
}

test('local spawn and fork use the live root selection from their first published step', async (t) => {
  const { host, personaDir } = createTreeFixture(t)
  await apply(host.ctx, { personaDir })
  const root = host.addAgent('root', 'standard')
  host.runCommand(root, 'c1', 'on beta')
  const prefix = [...root.session.events]
  host.runCommand(root, 'c2', 'select alpha')

  const child = host.addAgent('spawn', 'standard', { origin: 'subagent', parentSession: root.id })
  const fork = host.addAgent('fork', 'ptc', { origin: 'subagent', parentSession: root.id, events: prefix })
  for (const agent of [child, fork]) {
    assert.equal(host.activeDefs(agent).length, 0, 'no child-local override before publication')
    host.publish(agent, root)
    assert.equal(host.activeDefs(agent).length, 1)
    assert.equal(host.activeDefs(agent)[0].text(), 'alpha body')
  }
  const childCommand = host.commandDef.handler({ agent: child, rawInput: 'off' })
  assert.equal(childCommand.kind, 'error')
  assert.match(childCommand.text, /root session/)
  const section = host.activeDefs(child)[0]
  host.runCommand(root, 'c3', 'select beta', 'error')
  assert.equal(section.text(), 'alpha body')
  host.runCommand(root, 'c4', 'select beta')
  assert.equal(host.activeDefs(child)[0], section)
  assert.equal(section.text(), 'beta body')
  assert.equal(host.activeDefs(fork)[0].text(), 'beta body')

  host.runCommand(root, 'c5', 'off')
  const late = host.addAgent('late', 'cordis', { origin: 'subagent', parentSession: root.id })
  host.publish(late, root)
  const tree = [root, child, fork, late]
  for (const agent of tree) assert.equal(host.activeDefs(agent).length, 0)
  host.runCommand(root, 'c6', 'on')
  for (const agent of tree) {
    assert.equal(host.activeDefs(agent).length, 1)
    assert.equal(host.activeDefs(agent)[0].text(), 'beta body')
  }
  assert.deepEqual(child.session.events, [])
  assert.deepEqual(fork.session.events, prefix)
  assert.equal(host.stateOf(fork.session).selectedPersonaId, 'beta')
})

test('nested agents follow the runtime root without crossing ordinary forks or other trees', async (t) => {
  const { host, personaDir } = createTreeFixture(t)
  await apply(host.ctx, { personaDir })
  const root = host.addAgent('root', 'standard')
  host.runCommand(root, 'r1', 'on alpha')
  const ordinaryFork = host.addAgent('ordinary', 'standard', { parentSession: root.id, events: root.session.events })
  const otherRoot = host.addAgent('other', 'standard')
  host.runCommand(otherRoot, 'o1', 'on beta')
  const otherChild = host.addAgent('other-child', 'ptc', { origin: 'subagent', parentSession: otherRoot.id })
  host.publish(otherChild, otherRoot)

  const parent = host.addAgent('parent', 'standard', { origin: 'subagent', parentSession: root.id })
  host.publish(parent, root)
  host.disposeAgent(parent)
  const nested = host.addAgent('nested', 'cordis', { origin: 'subagent', parentSession: parent.id })
  host.publish(nested, root)
  assert.equal(host.activeDefs(nested)[0].text(), 'alpha body')
  host.runCommand(root, 'r2', 'off')
  assert.equal(host.activeDefs(nested).length, 0)
  assert.equal(host.activeDefs(ordinaryFork)[0].text(), 'alpha body')
  assert.equal(host.activeDefs(otherRoot)[0].text(), 'beta body')
  assert.equal(host.activeDefs(otherChild)[0].text(), 'beta body')
  host.runCommand(root, 'r3', 'on beta')
  assert.equal(host.activeDefs(nested)[0].text(), 'beta body')
  assert.equal(host.activeDefs(parent).length, 0)
  assert.equal(host.activeDefs(ordinaryFork)[0].text(), 'alpha body')
})

test('preset support is evaluated on the target, independently of the root preset', async (t) => {
  const { host, personaDir } = createTreeFixture(t)
  await apply(host.ctx, { personaDir })
  const root = host.addAgent('root', 'standard')
  host.runCommand(root, 'c1', 'on alpha')
  const child = host.addAgent('child', 'minimal', { origin: 'subagent', parentSession: root.id })
  host.publish(child, root)
  assert.equal(host.activeDefs(child).length, 0)
  host.append(child, { type: 'agent-preset/selected', data: { agentPreset: 'standard' } })
  assert.equal(host.activeDefs(child)[0].text(), 'alpha body')
  host.append(root, { type: 'agent-preset/selected', data: { agentPreset: 'minimal' } })
  assert.equal(host.activeDefs(root).length, 0)
  assert.equal(host.activeDefs(child)[0].text(), 'alpha body')
  host.append(child, { type: 'agent-preset/selected', data: { agentPreset: 'chat' } })
  assert.equal(host.activeDefs(child).length, 0)
})

test('reload binds published children, waits for publication and discards cold instances', async (t) => {
  const { host, personaDir } = createTreeFixture(t)
  const root = host.addAgent('root', 'standard')
  host.runCommand(root, 'c1', 'on alpha')
  const meta = { origin: 'subagent', parentSession: root.id }
  const child = host.addAgent('child', 'standard', meta)
  host.publish(child, root)
  const pending = host.addAgent('pending', 'standard', meta)
  await apply(host.ctx, { personaDir })
  assert.equal(host.activeDefs(child)[0].text(), 'alpha body')
  assert.equal(host.activeDefs(pending).length, 0)
  host.emit('subagent/start', { id: 'remote', parentSessionId: root.id, local: false })
  host.publish(pending, root)
  assert.equal(host.activeDefs(pending)[0].text(), 'alpha body')

  host.disposeAgent(child)
  assert.equal(host.activeDefs(child).length, 0)
  host.runCommand(root, 'c2', 'select beta')
  const resumed = host.addAgent(child.id, 'standard', { ...meta, events: child.session.events })
  host.publish(resumed, root)
  assert.equal(host.activeDefs(resumed)[0].text(), 'beta body')
  host.runCommand(root, 'c3', 'off')
  await host.cleanup()
  await apply(host.ctx, { personaDir })
  assert.equal(host.activeDefs(resumed).length, 0)
  host.runCommand(root, 'c4', 'on')
  assert.equal(host.activeDefs(child).length, 0)
  assert.equal(host.activeDefs(resumed)[0].text(), 'beta body')
  assert.equal(host.activeDefs(pending).length, 1)
  await host.cleanup()
  for (const agent of [root, pending, resumed]) assert.equal(host.activeDefs(agent).length, 0)
})

test('reload does not swallow unrelated ownership errors', async (t) => {
  const { host, personaDir } = createTreeFixture(t)
  host.addAgent('child', 'standard', { origin: 'subagent', parentSession: 'root' })
  const failure = new Error('Unexpected ownership failure')
  host.ctx.subagents.rootOf = () => { throw failure }
  await assert.rejects(apply(host.ctx, { personaDir }), (error) => error === failure)
})

async function invokePersonaHttp(handler, options = {}) {
  const {
    method = 'POST',
    contentType = 'application/json',
    body = '{}',
  } = options
  const peer = Object.hasOwn(options, 'peer') ? options.peer : { principal: { kind: 'owner' } }
  const request = Readable.from([Buffer.from(body)])
  request.method = method
  request.headers = {
    'content-type': contentType,
    ...(Buffer.byteLength(body) > PERSONA_API_BODY_LIMIT
      ? { 'content-length': String(Buffer.byteLength(body)) }
      : {}),
  }

  return new Promise((resolve, reject) => {
    const response = {
      statusCode: 0,
      headers: {},
      setHeader(name, value) {
        this.headers[name.toLowerCase()] = value
      },
      end(text) {
        try {
          resolve({ status: this.statusCode, headers: this.headers, payload: JSON.parse(text) })
        } catch (error) {
          reject(error)
        }
      },
    }
    handler(request, response, peer).catch(reject)
  })
}

test('plugin apply writes the canonical user library, selects any source, and falls back on deletion', async (t) => {
  const home = makeTempDir(t, 'persona-home-')
  const importedDir = makeTempDir(t, 'persona-import-')
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(() => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  })

  const userDir = path.join(home, 'data', 'dsh-meteo-plugin-kit', 'personas')
  writeAuthorPersona(importedDir, 'alpha.md', { id: 'alpha', name: 'Imported Alpha', body: 'imported alpha body' })
  writeAuthorPersona(importedDir, 'beta.md', { id: 'beta', name: 'Imported Beta', body: 'beta body' })
  const bundledDefault = fs.readFileSync(new URL('../../components/persona/personas/default.md', import.meta.url), 'utf8')
  const defaultBody = parsePersonaMarkdown(bundledDefault).body

  const host = createFakePluginHost({ withWebServer: true })
  const existing = host.addAgent('s1', 'standard')
  assert.equal(await apply(host.ctx, { personaDir: importedDir }), undefined, 'plugin apply must not return an effect value')
  const userStore = new UserPersonaStore({ dir: userDir })

  assert.equal(fs.existsSync(userDir), true, 'activation creates the canonical user library')
  assert.equal(host.routes.length, 1)
  assert.equal(host.routes[0].kind, 'exact')
  assert.equal(host.routes[0].path, PERSONA_API_PATH)
  assert.equal(host.routes[0].auth, 'required')
  assert.equal(typeof host.routes[0].handler, 'function')
  assert.equal(host.projectionDef.key, PROJECTION_KEY)
  assert.equal(host.projectionDef.stateVersion, STATE_VERSION)
  assert.equal(host.commandDef.name, COMMAND_NAME)
  assert.equal(host.commandDef.handler({ agent: existing, rawInput: 'on missing' }).kind, 'error')
  assert.equal(host.commandDef.handler({ agent: existing, rawInput: 'on alpha' }).kind, 'success')
  assert.equal(host.commandDef.handler({ agent: existing, rawInput: 'bad' }).kind, 'error')
  assert.equal(host.activeDefs(existing).length, 1)
  assert.equal(host.activeDefs(existing)[0].text({ session: existing.session }), defaultBody)
  assert.equal(host.stateOf(existing.session).selectedPersonaId, null)

  host.runCommand(existing, 'c1', 'on alpha')
  assert.equal(host.activeDefs(existing)[0].text({ session: existing.session }), 'imported alpha body')

  const saved = await userStore.save({ id: 'alpha', name: 'User Alpha', body: 'user alpha body' }, null)
  assert.equal(saved.origin, 'user')
  const overrideDeadline = Date.now() + 3000
  while (host.activeDefs(existing)[0].text({ session: existing.session }) !== 'user alpha body' && Date.now() < overrideDeadline) {
    await delay(60)
  }
  assert.equal(host.activeDefs(existing)[0].text({ session: existing.session }), 'user alpha body')
  assert.equal(fs.existsSync(path.join(importedDir, 'alpha.md')), true, 'writing a user override leaves imports untouched')

  const gamma = await userStore.save({ id: 'gamma', name: 'Gamma', body: 'gamma body' }, null)
  const gammaDeadline = Date.now() + 3000
  while (host.commandDef.handler({ agent: existing, rawInput: 'select gamma' }).kind !== 'success' && Date.now() < gammaDeadline) {
    await delay(60)
  }
  host.runCommand(existing, 'c2', 'select gamma')
  const gammaActiveDeadline = Date.now() + 3000
  while (host.activeDefs(existing)[0].text({ session: existing.session }) !== 'gamma body' && Date.now() < gammaActiveDeadline) {
    await delay(60)
  }
  assert.equal(host.activeDefs(existing)[0].text({ session: existing.session }), 'gamma body')
  assert.equal(gamma.origin, 'user')

  fs.rmSync(path.join(userDir, 'gamma.md'))
  const fallbackDeadline = Date.now() + 3000
  while (host.activeDefs(existing)[0].text({ session: existing.session }) !== defaultBody && Date.now() < fallbackDeadline) {
    await delay(60)
  }
  assert.equal(host.activeDefs(existing)[0].text({ session: existing.session }), defaultBody)
  const missingView = host.projectionDef.wire.view(host.stateOf(existing.session))
  assert.equal(missingView.selectedPersonaId, 'gamma')
  const missingList = await invokePersonaHttp(host.routes[0].handler, { body: JSON.stringify({ action: 'list' }) })
  assert.equal(missingList.status, 200)
  assert.equal(missingList.payload.result.some((item) => item.id === 'gamma'), false)

  writeUserPersona(userDir, { id: 'gamma', name: 'Gamma Restored', body: 'restored gamma body' })
  const restoreDeadline = Date.now() + 3000
  while (host.activeDefs(existing)[0].text({ session: existing.session }) !== 'restored gamma body' && Date.now() < restoreDeadline) {
    await delay(60)
  }
  assert.equal(host.activeDefs(existing)[0].text({ session: existing.session }), 'restored gamma body')

  host.runCommand(existing, 'c3', 'select alpha')
  fs.rmSync(path.join(userDir, 'alpha.md'))
  const revealDeadline = Date.now() + 3000
  while (host.activeDefs(existing)[0].text({ session: existing.session }) !== 'imported alpha body' && Date.now() < revealDeadline) {
    await delay(60)
  }
  assert.equal(host.activeDefs(existing)[0].text({ session: existing.session }), 'imported alpha body')
  const revealedView = host.projectionDef.wire.view(host.stateOf(existing.session))
  assert.equal(revealedView.selectedPersonaId, 'alpha')
  const revealedList = await invokePersonaHttp(host.routes[0].handler, { body: JSON.stringify({ action: 'list' }) })
  assert.equal(revealedList.status, 200)
  assert.equal(revealedList.payload.result.find((item) => item.id === 'alpha').origin, 'imported')

  writeUserPersona(userDir, { id: 'alpha', name: 'User Alpha Restored', body: 'restored alpha body' })
  const alphaDeadline = Date.now() + 3000
  while (host.activeDefs(existing)[0].text({ session: existing.session }) !== 'restored alpha body' && Date.now() < alphaDeadline) {
    await delay(60)
  }
  assert.equal(host.activeDefs(existing)[0].text({ session: existing.session }), 'restored alpha body')
  host.runCommand(existing, 'c4', 'off')
  assert.equal(host.activeDefs(existing).length, 0)
  host.runCommand(existing, 'c5', 'on', 'success')
  assert.equal(host.activeDefs(existing)[0].text({ session: existing.session }), 'restored alpha body')

  host.append(existing, { type: 'agent-preset/selected', data: { agentPreset: 'minimal' } })
  assert.equal(host.activeDefs(existing).length, 0)
  host.append(existing, { type: 'agent-preset/selected', data: { agentPreset: 'ptc' } })
  assert.equal(host.activeDefs(existing).length, 1)

  const created = host.addAgent('s2', 'cordis')
  assert.equal(host.activeDefs(created)[0].text({ session: created.session }), defaultBody)
  host.runCommand(created, 'c6', 'select beta')
  assert.equal(host.activeDefs(created)[0].text({ session: created.session }), 'beta body')

  host.disposeAgent(created)
  assert.equal(host.activeDefs(created).length, 0)

  await host.cleanup()
  assert.equal(host.activeDefs(existing).length, 0)
  assert.equal(host.projectionDisposed, true)
  assert.equal(host.routes[0].disposed, true)
})

test('plugin apply still provides persona selection without a web server', async (t) => {
  const home = makeTempDir(t, 'persona-home-headless-')
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(() => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  })

  const host = createFakePluginHost()
  const agent = host.addAgent('s1', 'standard')
  assert.equal(await apply(host.ctx, {}), undefined)
  assert.equal(host.commandDef.name, COMMAND_NAME)
  assert.equal(host.activeDefs(agent).length, 1)
  await host.cleanup()
  assert.equal(host.activeDefs(agent).length, 0)
})
