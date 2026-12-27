import { isValidPersonaId } from './document.js'
import { PersonaOperationError } from './errors.js'

export class PersonaOperations {
  constructor({ store, catalog }) {
    this.store = store
    this.catalog = catalog
  }

  async listPersonas() {
    this.catalog.load()
    return this.catalog.getSnapshot().items
  }

  async readDocument(id) {
    if (!isValidPersonaId(id)) {
      throw new PersonaOperationError('invalid', `Invalid persona id: ${id}`)
    }
    this.catalog.load()
    const doc = this.catalog.get(id)
    if (doc === undefined) {
      throw new PersonaOperationError('not-found', `Persona not found: ${id}`)
    }
    if (doc.origin !== 'user') {
      return {
        id: doc.id,
        name: doc.name,
        description: doc.description,
        body: doc.body,
        origin: doc.origin,
        revision: null,
      }
    }

    let current
    try {
      current = this.store.readUserDocument(id)
    } catch (error) {
      throw new PersonaOperationError('conflict', `User persona file changed on disk: ${id}`)
    }
    if (current === null) {
      throw new PersonaOperationError('conflict', `User persona file no longer exists: ${id}`)
    }
    return {
      id: current.doc.id,
      name: current.doc.name,
      description: current.doc.description,
      body: current.doc.body,
      origin: 'user',
      revision: current.revision,
    }
  }

  async saveDocument(draft, expectedRevision) {
    const saved = await this.store.save(draft, expectedRevision)
    this.catalog.load()
    return {
      id: saved.doc.id,
      name: saved.doc.name,
      description: saved.doc.description,
      body: saved.doc.body,
      origin: 'user',
      revision: saved.revision,
    }
  }

  async deleteDocument(id, expectedRevision) {
    const deleted = await this.store.delete(id, expectedRevision)
    this.catalog.load()
    return deleted
  }
}
