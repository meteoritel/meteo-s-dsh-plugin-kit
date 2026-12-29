import fs from 'node:fs'
import { mkdir, readFile, unlink } from 'node:fs/promises'
import path from 'node:path'
import { atomicWrite, createKeyedLock, sha256 } from '../../shared/fs.js'
import {
  formatUserPersonaMarkdown,
  isValidPersonaId,
  normalizePersonaDraft,
  parseUserPersonaMarkdown,
} from './document.js'
import { PersonaOperationError } from './errors.js'

function readExistingSync(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

async function readExisting(filePath) {
  try {
    return await readFile(filePath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

function assertExpectedRevision(existing, target, id, expectedRevision) {
  if (expectedRevision === null) {
    if (existing !== null) {
      throw new PersonaOperationError('conflict', `A user persona file already exists: ${id}`)
    }
    return
  }
  if (existing === null) {
    throw new PersonaOperationError('conflict', `User persona file no longer exists: ${id}`)
  }
  let currentRevision
  try {
    currentRevision = sha256(existing)
    parseUserPersonaMarkdown(existing, target)
  } catch {
    throw new PersonaOperationError('conflict', `User persona file changed on disk: ${id}`)
  }
  if (currentRevision !== expectedRevision) {
    throw new PersonaOperationError('conflict', `User persona file changed on disk: ${id}`)
  }
}

export class UserPersonaStore {
  constructor({ dir }) {
    this.dir = dir
    this.withLock = createKeyedLock()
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
    const source = readExistingSync(filePath)
    if (source === null) return null
    const doc = parseUserPersonaMarkdown(source, filePath)
    return { doc, revision: sha256(source), source }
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
    return this.withLock(normalized.id, () => this.writeDocument(normalized, source, expectedRevision))
  }

  delete(id, expectedRevision) {
    if (!isValidPersonaId(id)) {
      return Promise.reject(new PersonaOperationError('invalid', `Invalid persona id: ${id}`))
    }
    if (typeof expectedRevision !== 'string' || expectedRevision.length === 0) {
      return Promise.reject(new PersonaOperationError('invalid', 'expectedRevision must be a content revision'))
    }
    return this.withLock(id, () => this.removeDocument(id, expectedRevision))
  }

  async writeDocument(doc, source, expectedRevision) {
    const target = this.targetPath(doc.id)
    const existing = await readExisting(target)
    assertExpectedRevision(existing, target, doc.id, expectedRevision)

    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    await atomicWrite(target, source, async () => {
      assertExpectedRevision(await readExisting(target), target, doc.id, expectedRevision)
    })

    return {
      doc: Object.freeze({ ...doc, filePath: target }),
      origin: 'user',
      revision: sha256(source),
    }
  }

  async removeDocument(id, expectedRevision) {
    const target = this.targetPath(id)
    const existing = await readExisting(target)
    assertExpectedRevision(existing, target, id, expectedRevision)

    try {
      await unlink(target)
    } catch (error) {
      if (error?.code === 'ENOENT') {
        throw new PersonaOperationError('conflict', `User persona file no longer exists: ${id}`)
      }
      throw error
    }
    return { id }
  }
}
