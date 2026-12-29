import path from 'node:path'
import { PERSONA_FORMAT_VERSION, PERSONA_ID_PATTERN } from './protocol.js'

export { PERSONA_FORMAT_VERSION, PERSONA_ID_PATTERN }

const USER_FIELDS = new Set(['schema_version', 'id', 'name', 'description'])

export function isValidPersonaId(id) {
  return typeof id === 'string' && PERSONA_ID_PATTERN.test(id)
}

function unquoteScalar(raw, filePath, lineNumber) {
  const value = raw.trim()
  if (value.startsWith('"')) {
    if (value.length < 2 || !value.endsWith('"')) {
      throw new Error(`${filePath}: unterminated quoted value on frontmatter line ${lineNumber}`)
    }
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(`${filePath}: invalid quoted value on frontmatter line ${lineNumber}`)
    }
  }
  if (value.startsWith("'")) {
    if (value.length < 2 || !value.endsWith("'")) {
      throw new Error(`${filePath}: unterminated quoted value on frontmatter line ${lineNumber}`)
    }
    return value.slice(1, -1)
  }
  return value
}

function readFrontmatter(source, filePath, fields, rawFields) {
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

  for (let i = 1; i < closingIndex; i++) {
    const line = lines[i]
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_-]*):[ \t]*(.*)$/)
    if (!match) {
      throw new Error(`${filePath}: unsupported frontmatter line ${i + 1} (expected flat 'key: value')`)
    }
    fields[match[1]] = unquoteScalar(match[2], filePath, i + 1)
    rawFields.add(match[1])
  }

  return { lines, closingIndex, fields }
}

function buildPersona(fields, lines, closingIndex, filePath, fallbackId) {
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

export function parsePersonaMarkdown(source, filePath = '<inline>') {
  const fields = {}
  const rawFields = new Set()
  const { lines, closingIndex } = readFrontmatter(source, filePath, fields, rawFields)
  const fallbackId = filePath !== '<inline>' ? path.basename(filePath, path.extname(filePath)) : ''
  return buildPersona(fields, lines, closingIndex, filePath, fallbackId)
}

export function parseUserPersonaMarkdown(source, filePath) {
  const fields = {}
  const rawFields = new Set()
  const { lines, closingIndex } = readFrontmatter(source, filePath, fields, rawFields)

  if (!rawFields.has('schema_version')) {
    throw new Error(`${filePath}: user persona requires frontmatter 'schema_version: ${PERSONA_FORMAT_VERSION}'`)
  }
  if (fields.schema_version !== String(PERSONA_FORMAT_VERSION)) {
    throw new Error(`${filePath}: unsupported persona schema_version '${fields.schema_version}'`)
  }
  for (const field of rawFields) {
    if (!USER_FIELDS.has(field)) {
      throw new Error(`${filePath}: unsupported user persona field '${field}'`)
    }
  }
  if (!rawFields.has('id')) {
    throw new Error(`${filePath}: user persona requires an explicit 'id'`)
  }

  const expectedFile = `${fields.id}.md`
  if (path.basename(filePath) !== expectedFile) {
    throw new Error(`${filePath}: user persona 'id' must match its file name '${expectedFile}'`)
  }
  return buildPersona(fields, lines, closingIndex, filePath, '')
}

export function normalizePersonaDraft(draft) {
  if (draft === null || typeof draft !== 'object') {
    throw new Error('Persona draft must be an object')
  }
  if (!isValidPersonaId(draft.id)) {
    throw new Error(`Persona id must match ${PERSONA_ID_PATTERN}`)
  }
  if (typeof draft.name !== 'string' || !draft.name.trim()) {
    throw new Error('Persona name must be a non-empty string')
  }
  if (draft.description !== undefined && typeof draft.description !== 'string') {
    throw new Error('Persona description must be a string')
  }
  if (typeof draft.body !== 'string' || !draft.body.trim()) {
    throw new Error('Persona body must be a non-empty string')
  }

  const name = draft.name.trim()
  const description = draft.description ? draft.description.trim() : ''
  if (/[\r\n]/.test(name)) throw new Error('Persona name must be a single line')
  if (/[\r\n]/.test(description)) throw new Error('Persona description must be a single line')

  return {
    id: draft.id,
    name,
    description,
    body: draft.body.trim(),
  }
}

export function formatUserPersonaMarkdown(draft) {
  const normalized = normalizePersonaDraft(draft)
  return [
    '---',
    `schema_version: ${PERSONA_FORMAT_VERSION}`,
    `id: ${normalized.id}`,
    `name: ${JSON.stringify(normalized.name)}`,
    `description: ${JSON.stringify(normalized.description)}`,
    '---',
    normalized.body,
    '',
  ].join('\n')
}
