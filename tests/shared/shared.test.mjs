import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { z } from 'zod'
import { atomicWrite, createKeyedLock, readUtf8WithLimit, sha256 } from '../../shared/fs.js'
import { createJsonPostHandler, HttpRequestError } from '../../shared/http.js'
import { kitDataPath, PACKAGE_ID } from '../../shared/identity.js'
import { postJson } from '../../shared/client/http.js'
import { ensureStyleSheet } from '../../shared/client/styles.js'
import { watchPageVisibility } from '../../shared/client/visibility.js'

async function invoke(handler, options = {}) {
  const {
    method = 'POST',
    contentType = 'application/json',
    body = '{}',
    headers = {},
  } = options
  const peer = Object.hasOwn(options, 'peer') ? options.peer : { principal: { kind: 'owner' } }
  const req = Readable.from([Buffer.from(body)])
  req.method = method
  req.headers = { 'content-type': contentType, ...headers }
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 0,
      headers: {},
      setHeader(name, value) {
        this.headers[name.toLowerCase()] = value
      },
      end(text) {
        resolve({ status: this.statusCode, headers: this.headers, payload: JSON.parse(text) })
      },
    }
    handler(req, res, peer).catch(reject)
  })
}

test('identity derives Host data paths under the canonical package id', () => {
  assert.equal(PACKAGE_ID, 'dsh-meteo-plugin-kit')
  const target = kitDataPath('plans', 'session-1')
  assert.ok(target.endsWith(path.join('data', 'dsh-meteo-plugin-kit', 'plans', 'session-1')))
})

test('fs helpers enforce keyed serialization, atomic commits, limits and strict UTF-8', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'meteo-shared-fs-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const withLock = createKeyedLock()
  const order = []
  await Promise.all([
    withLock('a', async () => {
      order.push('a1-start')
      await new Promise(resolve => setTimeout(resolve, 25))
      order.push('a1-end')
    }),
    withLock('a', async () => {
      order.push('a2')
    }),
    withLock('b', async () => {
      order.push('b1')
    }),
  ])
  assert.equal(order.indexOf('a1-end') < order.indexOf('a2'), true)
  assert.equal(order.includes('b1'), true)

  const file = path.join(dir, 'doc.txt')
  await atomicWrite(file, 'hello')
  assert.equal(await readFile(file, 'utf8'), 'hello')
  assert.equal(sha256('hello'), '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')

  await assert.rejects(
    atomicWrite(file, 'updated', () => {
      throw new Error('stale')
    }),
    /stale/,
  )
  assert.equal(await readFile(file, 'utf8'), 'hello')

  assert.equal(await readUtf8WithLimit(file, 16), 'hello')
  await assert.rejects(
    readUtf8WithLimit(file, 4, { tooLarge: () => Object.assign(new Error('big'), { code: 'size' }) }),
    error => error.code === 'size',
  )

  const badUtf8 = path.join(dir, 'bad.bin')
  await writeFile(badUtf8, Buffer.from([0xff, 0xfe]))
  await assert.rejects(
    readUtf8WithLimit(badUtf8, 16, { invalidEncoding: () => Object.assign(new Error('bad'), { code: 'encoding' }) }),
    error => error.code === 'encoding',
  )

  await assert.rejects(
    readUtf8WithLimit(dir, 16, { invalidType: () => Object.assign(new Error('dir'), { code: 'invalid' }) }),
    error => error.code === 'invalid',
  )
})

test('createJsonPostHandler enforces method, owner auth, media type, size limit and unified envelope', async () => {
  const schema = z.strictObject({ action: z.literal('ping'), value: z.string() })
  const handler = createJsonPostHandler({
    schema,
    maxBytes: 64,
    handle: async ({ value }) => ({ pong: value }),
    mapError(error) {
      if (error.code === 'conflict') {
        return { status: 409, code: 'conflict', message: error.message, extra: { latest: { version: 2 } } }
      }
      return null
    },
  })

  const ok = await invoke(handler, { body: JSON.stringify({ action: 'ping', value: 'ok' }) })
  assert.equal(ok.status, 200)
  assert.equal(ok.headers['cache-control'], 'no-store')
  assert.equal(ok.headers['x-content-type-options'], 'nosniff')
  assert.deepEqual(ok.payload, { result: { pong: 'ok' } })

  const wrongMethod = await invoke(handler, { method: 'GET' })
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.headers.allow, 'POST')
  assert.equal(wrongMethod.payload.error.code, 'method')

  const denied = await invoke(handler, { peer: { principal: { kind: 'guest' } } })
  assert.equal(denied.status, 403)
  assert.equal(denied.payload.error.code, 'denied')

  const missingPeer = await invoke(handler, { peer: undefined })
  assert.equal(missingPeer.status, 403)
  assert.equal(missingPeer.payload.error.code, 'denied')

  const wrongType = await invoke(handler, { contentType: 'text/plain' })
  assert.equal(wrongType.status, 415)
  assert.equal(wrongType.payload.error.code, 'type')

  const tooLarge = await invoke(handler, { body: JSON.stringify({ action: 'ping', value: 'x'.repeat(100) }) })
  assert.equal(tooLarge.status, 413)
  assert.equal(tooLarge.payload.error.code, 'payload-too-large')

  const badJson = await invoke(handler, { body: '{bad' })
  assert.equal(badJson.status, 400)
  assert.equal(badJson.payload.error.code, 'request')

  const badSchema = await invoke(handler, { body: JSON.stringify({ action: 'other' }) })
  assert.equal(badSchema.status, 400)
  assert.equal(badSchema.payload.error.code, 'request')

  const mappedHandler = createJsonPostHandler({
    schema,
    maxBytes: 64,
    handle: async () => {
      throw Object.assign(new Error('Changed'), { code: 'conflict' })
    },
    mapError: error => error.code === 'conflict'
      ? { status: 409, code: 'conflict', message: error.message, extra: { latest: { version: 3 } } }
      : null,
  })
  const conflict = await invoke(mappedHandler, { body: JSON.stringify({ action: 'ping', value: 'x' }) })
  assert.equal(conflict.status, 409)
  assert.deepEqual(conflict.payload, { error: { code: 'conflict', message: 'Changed' }, latest: { version: 3 } })

  const directErrorHandler = createJsonPostHandler({
    schema,
    maxBytes: 64,
    handle: async () => {
      throw new HttpRequestError(404, 'expired', 'Missing')
    },
  })
  const notFound = await invoke(directErrorHandler, { body: JSON.stringify({ action: 'ping', value: 'x' }) })
  assert.equal(notFound.status, 404)
  assert.deepEqual(notFound.payload, { error: { code: 'expired', message: 'Missing' } })
})

test('client helpers unwrap unified envelope, mount stylesheets once and watch page visibility', async (t) => {
  const originalFetch = globalThis.fetch
  const originalDocument = globalThis.document
  const originalWindow = globalThis.window
  t.after(() => {
    globalThis.fetch = originalFetch
    globalThis.document = originalDocument
    globalThis.window = originalWindow
  })

  const styles = []
  const docListeners = new Map()
  const winListeners = new Map()
  globalThis.document = {
    baseURI: 'http://localhost:3000/app/',
    hidden: false,
    visibilityState: 'visible',
    head: {
      querySelector(selector) {
        const match = /^style\[data-meteo-style="([^"]+)"\]$/.exec(selector)
        return match ? styles.find(item => item.dataset.meteoStyle === match[1]) ?? null : null
      },
      appendChild(node) {
        styles.push(node)
      },
    },
    createElement(tag) {
      return { tag, dataset: {}, textContent: '' }
    },
    addEventListener(type, fn) {
      docListeners.set(type, fn)
    },
    removeEventListener(type) {
      docListeners.delete(type)
    },
  }
  globalThis.window = {
    addEventListener(type, fn) {
      winListeners.set(type, fn)
    },
    removeEventListener(type) {
      winListeners.delete(type)
    },
  }

  let requestedUrl
  globalThis.fetch = async (url) => {
    requestedUrl = String(url)
    return { ok: true, status: 200, text: async () => JSON.stringify({ result: { id: 'a' } }) }
  }
  assert.deepEqual(await postJson('/meteo-test/api', { action: 'list' }), { id: 'a' })
  assert.equal(requestedUrl, 'http://localhost:3000/app/meteo-test/api')

  globalThis.fetch = async () => ({
    ok: false,
    status: 409,
    text: async () => JSON.stringify({ error: { code: 'conflict', message: 'Stale' }, latest: { v: 2 } }),
  })
  await assert.rejects(postJson('/meteo-test/api', {}), error => {
    assert.equal(error.code, 'conflict')
    assert.equal(error.message, 'Stale')
    assert.deepEqual(error.latest, { v: 2 })
    return true
  })

  ensureStyleSheet('meteo-test', '.a { color: red }')
  ensureStyleSheet('meteo-test', '.a { color: red }')
  assert.equal(styles.length, 1)
  ensureStyleSheet('meteo-test', '.a { color: blue }')
  assert.equal(styles.length, 1)
  assert.equal(styles[0].textContent, '.a { color: blue }')

  let hits = 0
  const stop = watchPageVisibility(() => { hits++ })
  winListeners.get('focus')()
  assert.equal(hits, 1)
  globalThis.document.hidden = true
  docListeners.get('visibilitychange')()
  assert.equal(hits, 1)
  globalThis.document.hidden = false
  docListeners.get('visibilitychange')()
  assert.equal(hits, 2)
  stop()
  assert.equal(winListeners.size, 0)
  assert.equal(docListeners.size, 0)
})
