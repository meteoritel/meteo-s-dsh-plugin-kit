import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createPersonaClientStore,
  EMPTY_PERSONA_DRAFT,
  resolvePersonaLibraryState,
  samePersonaDraft,
} from '../../components/persona/client/store.js'

test('persona client store manages library refresh, optimistic upsert and editor lifecycle', async () => {
  const items = [
    { id: 'zeta', name: 'Zeta', description: 'last', origin: 'user' },
    { id: 'default', name: 'Default', description: 'base', origin: 'bundled' },
  ]
  let calls = 0
  const store = createPersonaClientStore(async (body) => {
    calls++
    assert.deepEqual(body, { action: 'list' })
    return items
  })

  assert.equal(store.getLibrarySnapshot().status, 'loading')
  let updates = 0
  const stop = store.subscribeLibrary(() => { updates++ })
  await store.refreshLibrary()
  assert.equal(calls, 1)
  assert.equal(store.getLibrarySnapshot().status, 'ready')
  assert.deepEqual(store.getLibrarySnapshot().personas.map(p => p.id), ['default', 'zeta'])
  assert.ok(updates >= 1)

  store.upsertLibraryPersona({ id: 'alpha', name: 'Alpha', description: 'first', origin: 'user' })
  assert.deepEqual(store.getLibrarySnapshot().personas.map(p => p.id), ['alpha', 'default', 'zeta'])

  assert.equal(store.getEditorSnapshot(), null)
  store.openEditor('alpha')
  const first = store.getEditorSnapshot()
  assert.equal(first.initialId, 'alpha')
  store.openEditor('zeta')
  assert.equal(store.getEditorSnapshot(), first, 'second open while already open is ignored')
  store.closeEditor()
  assert.equal(store.getEditorSnapshot(), null)

  stop()
  store.dispose()
})

test('resolvePersonaLibraryState and samePersonaDraft distinguish effective and missing selections', () => {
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
  assert.equal(samePersonaDraft(EMPTY_PERSONA_DRAFT, { id: '', name: '', description: '', body: '' }), true)
  assert.equal(samePersonaDraft(EMPTY_PERSONA_DRAFT, { id: 'a', name: '', description: '', body: '' }), false)
})
