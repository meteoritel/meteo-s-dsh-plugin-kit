import { Readable } from 'node:stream'

export async function invokeJson(handler, options = {}) {
  const { method = 'POST', contentType = 'application/json', body = '{}', headers = {} } = options
  const peer = Object.hasOwn(options, 'peer') ? options.peer : { principal: { kind: 'owner' } }
  const request = Readable.from([Buffer.from(body)])
  request.method = method
  request.headers = { 'content-type': contentType, ...headers }

  const response = {
    headers: {},
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value
    },
    end(text) {
      this.payload = JSON.parse(text)
    },
  }
  await handler(request, response, peer)
  return { status: response.statusCode, headers: response.headers, payload: response.payload }
}
