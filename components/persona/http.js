import { z } from 'zod'
import { createJsonPostHandler } from '../../shared/http.js'
import { PersonaOperationError } from './errors.js'
import { PERSONA_API_BODY_LIMIT, PERSONA_API_PATH } from './protocol.js'

export { PERSONA_API_BODY_LIMIT, PERSONA_API_PATH }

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

function statusForOperationError(error) {
  if (error.code === 'not-found') return 404
  if (error.code === 'conflict') return 409
  return 400
}

function dispatch(operations, request) {
  if (request.action === 'list') return operations.listPersonas()
  if (request.action === 'read') return operations.readDocument(request.id)
  if (request.action === 'save') return operations.saveDocument(request.draft, request.expectedRevision)
  return operations.deleteDocument(request.id, request.expectedRevision)
}

export function createPersonaHttpHandler({ operations, logger }) {
  return createJsonPostHandler({
    schema: requestSchema,
    maxBytes: PERSONA_API_BODY_LIMIT,
    requireOwner: true,
    invalidBodyCode: 'request',
    invalidBodyMessage: 'Request body does not match a supported persona action',
    internalCode: 'internal',
    internalMessage: 'Persona operation failed',
    logContext: 'Persona document request failed',
    logger,
    handle: request => dispatch(operations, request),
    mapError(error) {
      if (!(error instanceof PersonaOperationError)) return null
      return {
        status: statusForOperationError(error),
        code: error.code,
        message: error.message,
      }
    },
  })
}
