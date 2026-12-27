import fs from 'node:fs'
import path from 'node:path'

export const PERSONA_ID_PATTERN = /^[a-z0-9-]+$/

export function isValidPersonaId(id) {
  return typeof id === 'string' && PERSONA_ID_PATTERN.test(id)
}

function unquoteScalar(raw) {
  const value = raw.trim()
  if (value.length >= 2) {
    const first = value[0]
    const last = value[value.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1)
    }
  }
  return value
}

export function parsePersonaMarkdown(source, filePath = '<inline>') {
  const text = String(source).replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  if (lines[0]?.trim() !== '---') {
    throw new Error(`${filePath}: missing opening frontmatter delimiter '---'`)
  }

  let closingIndex = -1
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      closingIndex = i
      break
    }
  }
  if (closingIndex === -1) {
    throw new Error(`${filePath}: missing closing frontmatter delimiter '---'`)
  }

  const fields = {}
  for (let i = 1; i < closingIndex; i++) {
    const line = lines[i]
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_-]*):[ \t]*(.*)$/)
    if (!match) {
      throw new Error(`${filePath}: unsupported frontmatter line ${i + 1} (expected flat 'key: value')`)
    }
    fields[match[1]] = unquoteScalar(match[2])
  }

  const fallbackId = filePath !== '<inline>' ? path.basename(filePath, path.extname(filePath)) : ''
  const id = fields.id || fallbackId
  if (!isValidPersonaId(id)) {
    throw new Error(`${filePath}: frontmatter 'id' must match ${PERSONA_ID_PATTERN}`)
  }
  if (!fields.name || !fields.name.trim()) {
    throw new Error(`${filePath}: frontmatter 'name' must be a non-empty string`)
  }
  const body = lines.slice(closingIndex + 1).join('\n').trim()
  if (!body) {
    throw new Error(`${filePath}: persona body must be non-empty`)
  }

  return Object.freeze({
    id,
    name: fields.name.trim(),
    description: fields.description ? fields.description.trim() : '',
    body,
    filePath,
  })
}

export class PersonaCatalog {
  constructor({ dirs, logger, debounceMs = 100 }) {
    this.dirs = [...dirs]
    this.logger = logger
    this.debounceMs = debounceMs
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

  subscribe(listener) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  load() {
    if (this.closed) return false
    const nextById = new Map()
    const sourceDirs = new Map()

    for (const dir of this.dirs) {
      let entries
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch (error) {
        if (error && error.code === 'ENOENT') continue
        this.logger?.warn('Skipping unreadable persona directory %s: %s', dir, error.message)
        continue
      }
      const files = entries
        .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
        .map((entry) => entry.name)
        .sort()

      for (const fileName of files) {
        const filePath = path.join(dir, fileName)
        try {
          const doc = parsePersonaMarkdown(fs.readFileSync(filePath, 'utf8'), filePath)
          if (nextById.has(doc.id) && sourceDirs.get(doc.id) === dir) {
            this.logger?.warn('Duplicate persona id %s in %s; keeping lexicographically last file', doc.id, dir)
          }
          nextById.set(doc.id, doc)
          sourceDirs.set(doc.id, dir)
        } catch (error) {
          this.logger?.warn('Skipping invalid persona file %s: %s', filePath, error.message)
        }
      }
    }

    const sortedDocs = [...nextById.values()].sort((a, b) => a.id.localeCompare(b.id))
    const signature = JSON.stringify(sortedDocs.map((doc) => [doc.id, doc.name, doc.description, doc.body]))
    if (signature === this.signature) return false

    this.byId = nextById
    this.signature = signature
    const items = Object.freeze(sortedDocs.map((doc) => Object.freeze({
      id: doc.id,
      name: doc.name,
      description: doc.description,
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
    for (const dir of this.dirs) {
      if (!fs.existsSync(dir)) continue
      try {
        const watcher = fs.watch(dir, { persistent: false }, (eventType) => {
          if (eventType !== 'rename' && eventType !== 'change') return
          this.scheduleReload()
        })
        watcher.on('error', (error) => {
          this.logger?.warn('Persona directory watcher error on %s: %s', dir, error.message)
        })
        this.watchers.push(watcher)
      } catch (error) {
        this.logger?.warn('Cannot watch persona directory %s: %s', dir, error.message)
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
