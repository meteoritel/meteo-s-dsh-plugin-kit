import { z } from 'zod'
import { PersonaOperationError } from './errors.js'

export const PERSONA_API_PATH = '/meteo-persona/api/document'
export const PERSONA_API_BODY_LIMIT = 1024 * 1024

const draftSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  body: z.string(),
}).strict()

const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }).strict(),
  z.object({ action: z.literal('read'), id: z.string() }).strict(),
  z.object({
    action: z.literal('save'),
    draft: draftSchema,
    expectedRevision: z.string().nullable(),
  }).strict(),
  z.object({
    action: z.literal('delete'),
    id: z.string(),
    expectedRevision: z.string().min(1),
  }).strict(),
])

class RequestError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.end(body)
}

function readJsonBody(req) {
  const declared = Number(req.headers['content-length'])
  if (Number.isFinite(declared) && declared > PERSONA_API_BODY_LIMIT) {
    return Promise.reject(new RequestError(413, 'request', 'Request body is too large'))
  }

  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let overflow = false

    req.on('data', (chunk) => {
      size += chunk.length
      if (size > PERSONA_API_BODY_LIMIT) {
        overflow = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (overflow) {
        reject(new RequestError(413, 'request', 'Request body is too large'))
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new RequestError(400, 'request', 'Request body must be valid JSON'))
      }
    })
    req.on('error', () => {
      reject(new RequestError(400, 'request', 'Request body could not be read'))
    })
  })
}

function statusForOperationError(error) {
  if (error.code === 'not-found') return 404
  if (error.code === 'conflict') return 409
  return 400
}

async function dispatch(operations, request) {
  if (request.action === 'list') return operations.listPersonas()
  if (request.action === 'read') return operations.readDocument(request.id)
  if (request.action === 'save') return operations.saveDocument(request.draft, request.expectedRevision)
  return operations.deleteDocument(request.id, request.expectedRevision)
}

export function createPersonaHttpHandler({ operations, logger }) {
  return async function handlePersonaRequest(req, res) {
    try {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')
        throw new RequestError(405, 'request', 'Method not allowed')
      }
      const contentType = String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase()
      if (contentType !== 'application/json') {
        throw new RequestError(415, 'request', 'Content-Type must be application/json')
      }

      const parsedJson = await readJsonBody(req)
      const parsed = requestSchema.safeParse(parsedJson)
      if (!parsed.success) {
        throw new RequestError(400, 'request', 'Request body does not match a supported persona action')
      }

      const result = await dispatch(operations, parsed.data)
      sendJson(res, 200, { ok: true, result })
    } catch (error) {
      if (error instanceof RequestError) {
        sendJson(res, error.status, { ok: false, error: { code: error.code, message: error.message } })
        return
      }
      if (error instanceof PersonaOperationError) {
        sendJson(res, statusForOperationError(error), {
          ok: false,
          error: { code: error.code, message: error.message },
        })
        return
      }
      logger?.warn('Persona document request failed: %s', error?.message ?? String(error))
      sendJson(res, 500, { ok: false, error: { code: 'internal', message: 'Persona operation failed' } })
    }
  }
}
