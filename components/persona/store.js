import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  formatUserPersonaMarkdown,
  isValidPersonaId,
  normalizePersonaDraft,
  parseUserPersonaMarkdown,
} from './document.js'
import { PersonaOperationError } from './errors.js'

function revisionOf(source) {
  return crypto.createHash('sha256').update(source, 'utf8').digest('hex')
}

function readExisting(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

export class UserPersonaStore {
  constructor({ dir }) {
    this.dir = dir
    this.queue = Promise.resolve()
  }

  ensureDir() {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
  }

  targetPath(id) {
    if (!isValidPersonaId(id)) {
      throw new PersonaOperationError('invalid', `Invalid persona id: ${id}`)
    }
    return path.join(this.dir, `${id}.md`)
  }

  readUserDocument(id) {
    const filePath = this.targetPath(id)
    const source = readExisting(filePath)
    if (source === null) return null
    const doc = parseUserPersonaMarkdown(source, filePath)
    return { doc, revision: revisionOf(source), source }
  }

  save(draft, expectedRevision) {
    let source
    let normalized
    try {
      normalized = normalizePersonaDraft(draft)
      source = formatUserPersonaMarkdown(normalized)
    } catch (error) {
      return Promise.reject(new PersonaOperationError('invalid', error.message))
    }
    if (expectedRevision !== null && typeof expectedRevision !== 'string') {
      return Promise.reject(new PersonaOperationError('invalid', 'expectedRevision must be null or a content revision'))
    }

    const operation = this.queue.then(() => this.writeDocument(normalized, source, expectedRevision))
    this.queue = operation.then(() => undefined, () => undefined)
    return operation
  }

  delete(id, expectedRevision) {
    if (!isValidPersonaId(id)) {
      return Promise.reject(new PersonaOperationError('invalid', `Invalid persona id: ${id}`))
    }
    if (typeof expectedRevision !== 'string' || expectedRevision.length === 0) {
      return Promise.reject(new PersonaOperationError('invalid', 'expectedRevision must be a content revision'))
    }

    const operation = this.queue.then(() => this.removeDocument(id, expectedRevision))
    this.queue = operation.then(() => undefined, () => undefined)
    return operation
  }

  writeDocument(doc, source, expectedRevision) {
    const target = this.targetPath(doc.id)
    const existing = readExisting(target)

    if (expectedRevision === null) {
      if (existing !== null) {
        throw new PersonaOperationError('conflict', `A user persona file already exists: ${doc.id}`)
      }
    } else {
      if (existing === null) {
        throw new PersonaOperationError('conflict', `User persona file no longer exists: ${doc.id}`)
      }
      let currentRevision
      try {
        currentRevision = revisionOf(existing)
        parseUserPersonaMarkdown(existing, target)
      } catch {
        throw new PersonaOperationError('conflict', `User persona file changed on disk: ${doc.id}`)
      }
      if (currentRevision !== expectedRevision) {
        throw new PersonaOperationError('conflict', `User persona file changed on disk: ${doc.id}`)
      }
    }

    this.ensureDir()
    const tempPath = path.join(this.dir, `.${doc.id}.${crypto.randomUUID()}.tmp`)
    try {
      const fd = fs.openSync(tempPath, 'wx', 0o600)
      try {
        fs.writeFileSync(fd, source, 'utf8')
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      fs.renameSync(tempPath, target)
    } catch (error) {
      try {
        fs.unlinkSync(tempPath)
      } catch {
        // Preserve the write failure; leftover .tmp files are not persona documents.
      }
      throw error
    }

    const filePath = target
    return {
      doc: Object.freeze({ ...doc, filePath }),
      origin: 'user',
      revision: revisionOf(source),
    }
  }

  removeDocument(id, expectedRevision) {
    const target = this.targetPath(id)
    const existing = readExisting(target)
    if (existing === null) {
      throw new PersonaOperationError('conflict', `User persona file no longer exists: ${id}`)
    }

    let currentRevision
    try {
      currentRevision = revisionOf(existing)
      parseUserPersonaMarkdown(existing, target)
    } catch {
      throw new PersonaOperationError('conflict', `User persona file changed on disk: ${id}`)
    }
    if (currentRevision !== expectedRevision) {
      throw new PersonaOperationError('conflict', `User persona file changed on disk: ${id}`)
    }

    try {
      fs.unlinkSync(target)
    } catch (error) {
      if (error?.code === 'ENOENT') {
        throw new PersonaOperationError('conflict', `User persona file no longer exists: ${id}`)
      }
      throw error
    }
    return { id }
  }
}
