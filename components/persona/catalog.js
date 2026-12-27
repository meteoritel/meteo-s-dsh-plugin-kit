import fs from 'node:fs'
import path from 'node:path'
import {
  PERSONA_ID_PATTERN,
  isValidPersonaId,
  parsePersonaMarkdown,
  parseUserPersonaMarkdown,
} from './document.js'

export { PERSONA_ID_PATTERN, isValidPersonaId, parsePersonaMarkdown, parseUserPersonaMarkdown }

const SOURCE_ORDER = Object.freeze({ bundled: 0, imported: 1, user: 2 })

function parseSourceDocument(content, source, filePath) {
  return source.format === 'user'
    ? parseUserPersonaMarkdown(content, filePath)
    : parsePersonaMarkdown(content, filePath)
}

export class PersonaCatalog {
  constructor({ sources, logger, debounceMs = 100, defaultPersonaId = 'default' }) {
    this.sources = [...sources].sort((a, b) => SOURCE_ORDER[a.origin] - SOURCE_ORDER[b.origin])
    this.logger = logger
    this.debounceMs = debounceMs
    this.defaultPersonaId = defaultPersonaId
    this.byId = new Map()
    this.snapshot = Object.freeze({ revision: 0, docs: Object.freeze([]), items: Object.freeze([]) })
    this.signature = ''
    this.listeners = new Set()
    this.watchers = []
    this.timer = null
    this.started = false
    this.closed = false
  }

  get(id) {
    return this.byId.get(id)
  }

  getSnapshot() {
    return this.snapshot
  }

  resolve(selectedPersonaId) {
    if (selectedPersonaId !== null) {
      const selected = this.byId.get(selectedPersonaId)
      if (selected !== undefined) return { doc: selected, missingPersonaId: null }
      return {
        doc: this.byId.get(this.defaultPersonaId),
        missingPersonaId: selectedPersonaId,
      }
    }
    return {
      doc: this.byId.get(this.defaultPersonaId),
      missingPersonaId: null,
    }
  }

  subscribe(listener) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  load() {
    if (this.closed) return false
    const nextById = new Map()

    for (const source of this.sources) {
      let entries
      try {
        entries = fs.readdirSync(source.dir, { withFileTypes: true })
      } catch (error) {
        if (error && error.code === 'ENOENT') continue
        this.logger?.warn('Skipping unreadable persona directory %s: %s', source.dir, error.message)
        continue
      }
      const files = entries
        .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
        .map((entry) => entry.name)
        .sort()

      for (const fileName of files) {
        const filePath = path.join(source.dir, fileName)
        try {
          const parsed = parseSourceDocument(fs.readFileSync(filePath, 'utf8'), source, filePath)
          const doc = Object.freeze({ ...parsed, origin: source.origin })
          const existing = nextById.get(doc.id)
          if (existing !== undefined && existing.origin === source.origin) {
            this.logger?.warn('Duplicate persona id %s in %s; keeping lexicographically last file', doc.id, source.dir)
          }
          nextById.set(doc.id, doc)
        } catch (error) {
          this.logger?.warn('Skipping invalid persona file %s: %s', filePath, error.message)
        }
      }
    }

    const sortedDocs = [...nextById.values()].sort((a, b) => a.id.localeCompare(b.id))
    const signature = JSON.stringify(sortedDocs.map((doc) => [doc.id, doc.name, doc.description, doc.body, doc.origin]))
    if (signature === this.signature) return false

    this.byId = nextById
    this.signature = signature
    const items = Object.freeze(sortedDocs.map((doc) => Object.freeze({
      id: doc.id,
      name: doc.name,
      description: doc.description,
      origin: doc.origin,
    })))
    this.snapshot = Object.freeze({
      revision: this.snapshot.revision + 1,
      docs: Object.freeze(sortedDocs),
      items,
    })

    for (const listener of this.listeners) {
      listener(this.snapshot)
    }
    return true
  }

  start() {
    if (this.started || this.closed) return
    this.started = true
    for (const source of this.sources) {
      if (!fs.existsSync(source.dir)) continue
      try {
        const watcher = fs.watch(source.dir, { persistent: false }, (eventType) => {
          if (eventType !== 'rename' && eventType !== 'change') return
          this.scheduleReload()
        })
        watcher.on('error', (error) => {
          this.logger?.warn('Persona directory watcher error on %s: %s', source.dir, error.message)
        })
        this.watchers.push(watcher)
      } catch (error) {
        this.logger?.warn('Cannot watch persona directory %s: %s', source.dir, error.message)
      }
    }
  }

  scheduleReload() {
    if (this.timer || this.closed) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.load()
    }, this.debounceMs)
  }

  close() {
    this.closed = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    for (const watcher of this.watchers) {
      watcher.close()
    }
    this.watchers = []
    this.listeners.clear()
  }
}
