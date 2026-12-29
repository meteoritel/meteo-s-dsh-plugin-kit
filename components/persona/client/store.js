import { watchPageVisibility } from '../../../shared/client/visibility.js'

export const EMPTY_PERSONA_DRAFT = Object.freeze({ id: '', name: '', description: '', body: '' })

export function samePersonaDraft(left, right) {
  return left.id === right.id
    && left.name === right.name
    && left.description === right.description
    && left.body === right.body
}

export function normalizeLibraryItems(personas) {
  return [...personas]
    .map(item => ({
      id: item.id,
      name: item.name,
      description: item.description,
      origin: item.origin,
    }))
    .sort((left, right) => left.id.localeCompare(right.id))
}

export function resolvePersonaLibraryState(view, personas) {
  const selected = view.selectedPersonaId
  const hasSelected = selected !== null && personas.some(item => item.id === selected)
  const hasDefault = personas.some(item => item.id === 'default')
  return {
    effectivePersonaId: hasSelected ? selected : hasDefault ? 'default' : null,
    missingPersonaId: selected !== null && !hasSelected ? selected : null,
  }
}

export function createPersonaClientStore(request) {
  let editorRequest = null
  let editorSequence = 0
  const editorListeners = new Set()

  let library = Object.freeze({ status: 'loading', personas: Object.freeze([]) })
  let librarySequence = 0
  const libraryListeners = new Set()
  let stopWatching = null

  function publishEditor(next) {
    editorRequest = next
    for (const listener of editorListeners) listener()
  }

  function publishLibrary(next) {
    library = Object.freeze(next)
    for (const listener of libraryListeners) listener()
  }

  async function refreshLibrary() {
    const sequence = ++librarySequence
    if (library.personas.length === 0) {
      publishLibrary({ status: 'loading', personas: library.personas })
    }
    try {
      const personas = await request({ action: 'list' })
      if (sequence !== librarySequence) return library
      publishLibrary({ status: 'ready', personas: normalizeLibraryItems(personas) })
    } catch (error) {
      if (sequence === librarySequence && library.status !== 'ready') {
        publishLibrary({ status: 'error', personas: library.personas })
      }
      throw error
    }
    return library
  }

  function upsertLibraryPersona(doc) {
    librarySequence += 1
    const personas = library.personas.filter(item => item.id !== doc.id)
    personas.push({
      id: doc.id,
      name: doc.name,
      description: doc.description,
      origin: doc.origin,
    })
    publishLibrary({ status: 'ready', personas: normalizeLibraryItems(personas) })
  }

  function openEditor(initialId) {
    if (editorRequest !== null) return
    publishEditor({ key: ++editorSequence, initialId })
  }

  function closeEditor() {
    publishEditor(null)
  }

  return {
    request,
    getEditorSnapshot: () => editorRequest,
    subscribeEditor(listener) {
      editorListeners.add(listener)
      return () => editorListeners.delete(listener)
    },
    openEditor,
    closeEditor,
    getLibrarySnapshot: () => library,
    subscribeLibrary(listener) {
      libraryListeners.add(listener)
      if (libraryListeners.size === 1) {
        stopWatching = watchPageVisibility(() => {
          refreshLibrary().catch(() => {})
        })
      }
      return () => {
        libraryListeners.delete(listener)
        if (libraryListeners.size === 0 && stopWatching) {
          stopWatching()
          stopWatching = null
        }
      }
    },
    refreshLibrary,
    upsertLibraryPersona,
    dispose() {
      if (stopWatching) {
        stopWatching()
        stopWatching = null
      }
      editorListeners.clear()
      libraryListeners.clear()
      editorRequest = null
    },
  }
}
