import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createPersonaClientStore,
  resolvePersonaLibraryState,
  samePersonaDraft,
} from '../../components/persona/client/store.js'

test('a late library response cannot replace a newer local edit or expose the document body', async (t) => {
  const zeta = { id: 'zeta', name: 'Zeta', description: 'last', origin: 'user' }
  const builtin = { id: 'default', name: 'Default', description: 'base', origin: 'bundled' }
  const pending = Promise.withResolvers()
  let response = [zeta, builtin]
  const store = createPersonaClientStore(async (body) => {
    assert.deepEqual(body, { action: 'list' })
    return response
  })
  t.after(() => store.dispose())
  let published
  const stop = store.subscribeLibrary(() => { published = store.getLibrarySnapshot() })
  assert.deepEqual(store.getLibrarySnapshot(), { status: 'loading', personas: [] })
  await store.refreshLibrary()
  assert.deepEqual(published, { status: 'ready', personas: [builtin, zeta] })

  response = pending.promise
  const refresh = store.refreshLibrary()
  const override = { ...builtin, name: 'Custom', origin: 'user' }
  store.upsertLibraryPersona({ ...override, body: 'private', revision: 'v1' })
  pending.resolve([builtin, zeta])
  await refresh
  assert.deepEqual(published, { status: 'ready', personas: [override, zeta] })
  assert.deepEqual(store.getLibrarySnapshot(), published)
  stop()
  store.upsertLibraryPersona({ ...zeta, id: 'alpha' })
  assert.deepEqual(store.getLibrarySnapshot().personas.map(item => item.id), ['alpha', 'default', 'zeta'])
  assert.deepEqual(published.personas, [override, zeta])
})

test('opening another persona cannot reset the active editor until it closes', () => {
  const store = createPersonaClientStore()
  store.openEditor('alpha')
  const firstKey = store.getEditorSnapshot().key
  store.openEditor('zeta')
  assert.deepEqual(store.getEditorSnapshot(), { key: firstKey, initialId: 'alpha' })
  store.closeEditor()
  assert.equal(store.getEditorSnapshot(), null)
  store.openEditor('zeta')
  assert.equal(store.getEditorSnapshot().initialId, 'zeta')
  assert.notEqual(store.getEditorSnapshot().key, firstKey)
})

test('missing selections fall back only when a default is present', () => {
  const personas = [{ id: 'default' }, { id: 'alpha' }]
  assert.deepEqual(resolvePersonaLibraryState({ selectedPersonaId: null }, personas), {
    effectivePersonaId: 'default',
    missingPersonaId: null,
  })
  assert.deepEqual(resolvePersonaLibraryState({ selectedPersonaId: 'alpha' }, personas), {
    effectivePersonaId: 'alpha',
    missingPersonaId: null,
  })
  assert.deepEqual(resolvePersonaLibraryState({ selectedPersonaId: 'gone' }, personas), {
    effectivePersonaId: 'default',
    missingPersonaId: 'gone',
  })
  assert.deepEqual(resolvePersonaLibraryState({ selectedPersonaId: 'gone' }, []), {
    effectivePersonaId: null,
    missingPersonaId: 'gone',
  })
})

test('each editable field participates in unsaved draft detection, not the revision', () => {
  const draft = { id: 'alpha', name: 'Alpha', description: 'first', body: 'text' }
  assert.equal(samePersonaDraft(draft, { ...draft, revision: 'v2' }), true)
  for (const field of ['id', 'name', 'description', 'body']) {
    assert.equal(samePersonaDraft(draft, { ...draft, [field]: 'changed' }), false, field)
  }
})
