export class HttpRequestError extends Error {
  constructor(status, code, message, extra) {
    super(message)
    this.name = 'HttpRequestError'
    this.status = status
    this.code = code
    this.extra = extra
  }
}

function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.end(JSON.stringify(payload))
}

async function readJsonBody(req, maxBytes) {
  const declared = Number(req.headers['content-length'])
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new HttpRequestError(413, 'payload-too-large', 'Request body is too large')
  }

  const chunks = []
  let size = 0
  try {
    for await (const chunk of req) {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
      size += buffer.length
      if (size > maxBytes) {
        throw new HttpRequestError(413, 'payload-too-large', 'Request body is too large')
      }
      chunks.push(buffer)
    }
  } catch (error) {
    if (error instanceof HttpRequestError) throw error
    throw new HttpRequestError(400, 'request', 'Request body could not be read')
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpRequestError(400, 'request', 'Request body must be valid JSON')
  }
}

export function createJsonPostHandler({
  schema,
  maxBytes,
  requireOwner = true,
  invalidBodyCode = 'request',
  invalidBodyMessage = 'Invalid request body',
  internalCode = 'internal',
  internalMessage = 'Request failed',
  logContext = 'HTTP request failed',
  handle,
  mapError,
  logger,
}) {
  return async function handleJsonPost(req, res, peer) {
    try {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')
        throw new HttpRequestError(405, 'method', 'Method not allowed')
      }
      if (requireOwner && peer?.principal?.kind !== 'owner') {
        throw new HttpRequestError(403, 'denied', 'Owner access required')
      }
      const contentType = String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase()
      if (contentType !== 'application/json') {
        throw new HttpRequestError(415, 'type', 'Content-Type must be application/json')
      }

      const raw = await readJsonBody(req, maxBytes)
      const parsed = schema.safeParse(raw)
      if (!parsed.success) {
        throw new HttpRequestError(400, invalidBodyCode, invalidBodyMessage)
      }

      const result = await handle(parsed.data, { req, res, peer })
      sendJson(res, 200, { ok: true, result })
    } catch (error) {
      if (error instanceof HttpRequestError) {
        sendJson(res, error.status, {
          ok: false,
          error: { code: error.code, message: error.message },
          ...(error.extra ?? {}),
        })
        return
      }
      if (mapError) {
        const mapped = await mapError(error)
        if (mapped) {
          sendJson(res, mapped.status, {
            ok: false,
            error: { code: mapped.code, message: mapped.message },
            ...(mapped.extra ?? {}),
          })
          return
        }
      }
      logger?.warn(`${logContext}: %s`, error?.message ?? String(error))
      sendJson(res, 500, { ok: false, error: { code: internalCode, message: internalMessage } })
    }
  }
}
