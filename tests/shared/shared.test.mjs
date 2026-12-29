import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { z } from 'zod'
import { atomicWrite, createKeyedLock, readUtf8WithLimit } from '../../shared/fs.js'
import { createJsonPostHandler, HttpRequestError } from '../../shared/http.js'
import { kitDataPath } from '../../shared/identity.js'
import { postJson } from '../../shared/client/http.js'
import { ensureStyleSheet } from '../../shared/client/styles.js'
import { watchPageVisibility } from '../../shared/client/visibility.js'
import { invokeJson } from '../helpers/http.mjs'

async function tempDirectory(t) {
  const root = path.resolve('.local/temp')
  await mkdir(root, { recursive: true })
  const dir = await mkdtemp(path.join(root, 'shared-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('kit data follows the configured DSH home and stays under the package namespace', t => {
  const previous = process.env.DSH_HOME
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  })
  process.env.DSH_HOME = path.resolve('.local/temp/custom-home')
  assert.equal(
    kitDataPath('plans', 'session-1'),
    path.join(process.env.DSH_HOME, 'data', 'dsh-meteo-plugin-kit', 'plans', 'session-1'),
  )
})

test('a failed writer releases its queue without blocking unrelated keys', async () => {
  const withLock = createKeyedLock()
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  let state = 'initial'
  const first = withLock('a', async () => {
    state = 'writing'
    entered.resolve()
    await release.promise
    state = 'rolled back'
    throw new Error('stale')
  })
  await entered.promise
  const queued = withLock('a', () => state)
  const independent = await withLock('b', () => state)
  release.resolve()
  await assert.rejects(first, /stale/)
  assert.equal(independent, 'writing')
  assert.equal(await queued, 'rolled back')
})

test('atomic writes publish only after validation and leave no staging file on rejection', async t => {
  const dir = await tempDirectory(t)
  const file = path.join(dir, 'doc.txt')
  await atomicWrite(file, 'original')
  await assert.rejects(atomicWrite(file, 'replacement', async () => {
    assert.equal(await readFile(file, 'utf8'), 'original')
    throw new Error('stale')
  }), /stale/)
  assert.equal(await readFile(file, 'utf8'), 'original')
  assert.deepEqual(await readdir(dir), ['doc.txt'])
})

test('UTF-8 limits count bytes, accept the exact boundary and reject non-files or malformed input', async t => {
  const dir = await tempDirectory(t)
  const file = path.join(dir, 'doc.txt')
  await writeFile(file, '甲乙')
  assert.equal(await readUtf8WithLimit(file, 6), '甲乙')
  await assert.rejects(readUtf8WithLimit(file, 5), /exceeds the size limit/)
  await writeFile(file, Buffer.from([0xff, 0xfe]))
  await assert.rejects(readUtf8WithLimit(file, 6), /not valid UTF-8/)
  await assert.rejects(readUtf8WithLimit(dir, 6), /regular file/)
})

const schema = z.strictObject({ action: z.literal('ping'), value: z.string() })
const body = JSON.stringify({ action: 'ping', value: 'ok' })
const ping = createJsonPostHandler({ schema, maxBytes: 64, handle: ({ value }) => ({ pong: value }) })

test('owner POST returns a non-cacheable JSON envelope', async () => {
  const result = await invokeJson(ping, { body, contentType: 'Application/JSON; charset=utf-8' })
  assert.equal(result.status, 200)
  assert.equal(result.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(result.headers['cache-control'], 'no-store')
  assert.equal(result.headers['x-content-type-options'], 'nosniff')
  assert.deepEqual(result.payload, { ok: true, result: { pong: 'ok' } })
})

test('non-POST requests advertise the allowed method', async () => {
  const result = await invokeJson(ping, { method: 'GET' })
  assert.equal(result.status, 405)
  assert.equal(result.headers.allow, 'POST')
  assert.equal(result.payload.ok, false)
  assert.equal(result.payload.error.code, 'method')
})

for (const [reason, options, status, code] of [
  ['guest access', { peer: { principal: { kind: 'guest' } } }, 403, 'denied'],
  ['anonymous access', { peer: undefined }, 403, 'denied'],
  ['non-JSON content', { contentType: 'text/plain' }, 415, 'type'],
  ['oversized declared length', { headers: { 'content-length': '65' } }, 413, 'payload-too-large'],
  ['oversized UTF-8 body', { body: JSON.stringify({ action: 'ping', value: '字'.repeat(16) }) }, 413, 'payload-too-large'],
  ['invalid JSON', { body: '{bad' }, 400, 'request'],
  ['unsupported action', { body: JSON.stringify({ action: 'other', value: 'ok' }) }, 400, 'request'],
]) {
  test(`POST rejects ${reason}`, async () => {
    const result = await invokeJson(ping, { body, ...options })
    assert.equal(result.status, status)
    assert.equal(result.payload.ok, false)
    assert.equal(result.payload.error.code, code)
  })
}

test('request errors keep their status and unknown failures hide private details', async () => {
  const handler = createJsonPostHandler({
    schema, maxBytes: 64,
    handle({ value }) {
      if (value === 'expired') throw new HttpRequestError(404, 'expired', 'Missing')
      throw new Error('private file path')
    },
  })
  const missing = await invokeJson(handler, { body: JSON.stringify({ action: 'ping', value: 'expired' }) })
  assert.equal(missing.status, 404)
  assert.deepEqual(missing.payload, { ok: false, error: { code: 'expired', message: 'Missing' } })
  const failed = await invokeJson(handler, { body })
  assert.equal(failed.status, 500)
  assert.deepEqual(failed.payload, { ok: false, error: { code: 'internal', message: 'Request failed' } })
})

test('postJson resolves the app base, sends JSON and unwraps results', async t => {
  globalThis.document = { baseURI: 'http://localhost:3000/app/' }
  t.after(() => { delete globalThis.document })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const request = new Request(url, options)
    assert.equal(request.url, 'http://localhost:3000/app/meteo-test/api')
    assert.equal(request.credentials, 'same-origin')
    assert.equal(request.cache, 'no-store')
    const response = await invokeJson(ping, {
      method: request.method,
      contentType: request.headers.get('content-type'),
      body: await request.text(),
    })
    return Response.json(response.payload, { status: response.status })
  })
  const result = await postJson('/meteo-test/api', { action: 'ping', value: 'round trip' })
  assert.deepEqual(result, { pong: 'round trip' })
})

test('postJson exposes a mapped HTTP conflict with the latest version', async t => {
  const handler = createJsonPostHandler({
    schema, maxBytes: 64,
    handle() { throw new Error('Changed') },
    mapError: error => ({ status: 409, code: 'conflict', message: error.message, extra: { latest: { version: 3 } } }),
  })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const response = await invokeJson(handler, { body: options.body })
    assert.deepEqual(response.payload, { ok: false, error: { code: 'conflict', message: 'Changed' }, latest: { version: 3 } })
    return Response.json(response.payload, { status: response.status })
  })
  await assert.rejects(postJson('/api', { action: 'ping', value: 'save' }), {
    status: 409, code: 'conflict', message: 'Changed', latest: { version: 3 },
  })
})

test('updating a stylesheet changes only the matching sheet without mounting duplicates', t => {
  const styles = []
  globalThis.document = {
    head: {
      querySelector(selector) {
        const id = selector.match(/\[data-[\w-]+=["']([^"']+)["']\]/)?.[1]
        return styles.find(style => Object.values(style.dataset).includes(id))
      },
      appendChild(node) { styles.push(node) },
    },
    createElement() { return { dataset: {} } },
  }
  t.after(() => { delete globalThis.document })
  ensureStyleSheet('persona', 'original')
  ensureStyleSheet('plan', 'independent')
  ensureStyleSheet('persona', 'updated')
  assert.deepEqual(styles.map(style => style.textContent), ['updated', 'independent'])
})

test('visibility notifications ignore hidden pages and stop on unsubscribe', t => {
  globalThis.window = new EventTarget()
  globalThis.document = new EventTarget()
  t.after(() => {
    delete globalThis.window
    delete globalThis.document
  })
  const focus = () => window.dispatchEvent(new Event('focus'))
  const change = () => document.dispatchEvent(new Event('visibilitychange'))
  let hits = 0
  const stop = watchPageVisibility(() => { hits++ })
  focus()
  assert.equal(hits, 1)
  document.hidden = true
  change()
  focus()
  assert.equal(hits, 1)
  document.hidden = false
  change()
  assert.equal(hits, 2)
  stop()
  focus()
  change()
  assert.equal(hits, 2)
})
