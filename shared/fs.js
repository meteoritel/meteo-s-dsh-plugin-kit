import { createHash, randomUUID } from 'node:crypto'
import { lstat, open, rename, rm } from 'node:fs/promises'

export function sha256(content) {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

export function createKeyedLock() {
  const locks = new Map()
  return async function withLock(key, work) {
    const previous = locks.get(key)
    const gate = Promise.withResolvers()
    locks.set(key, gate.promise)
    await previous
    try {
      return await work()
    } finally {
      gate.resolve()
      if (locks.get(key) === gate.promise) locks.delete(key)
    }
  }
}

export async function atomicWrite(filename, content, beforeCommit) {
  const temp = `${filename}.${randomUUID()}.tmp`
  const file = await open(temp, 'wx', 0o600)
  try {
    try {
      await file.writeFile(content, 'utf8')
      await file.sync()
    } finally {
      await file.close()
    }
    if (beforeCommit) await beforeCommit()
    await rename(temp, filename)
  } finally {
    await rm(temp, { force: true })
  }
}

export async function readUtf8WithLimit(filename, limit, errors = {}) {
  const invalidType = errors.invalidType ?? (() => new Error('Expected a regular file'))
  const tooLarge = errors.tooLarge ?? (() => new Error('File exceeds the size limit'))
  const invalidEncoding = errors.invalidEncoding ?? (() => new Error('File is not valid UTF-8'))

  if (!(await lstat(filename)).isFile()) throw invalidType()
  const file = await open(filename, 'r')
  try {
    const bytes = Buffer.allocUnsafe(limit + 1)
    let size = 0
    while (size <= limit) {
      const { bytesRead } = await file.read(bytes, size, bytes.length - size)
      if (!bytesRead) break
      size += bytesRead
    }
    if (size > limit) throw tooLarge()
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, size))
    } catch {
      throw invalidEncoding()
    }
  } finally {
    await file.close()
  }
}
