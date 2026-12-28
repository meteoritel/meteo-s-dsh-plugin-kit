import { digest, feedbackText, sameRef } from '../protocol.js'

function openDatabase(factory) {
  return new Promise((resolve, reject) => {
    const request = factory.open('meteo-plan-drafts', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('sessions')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Draft database blocked'))
  })
}

function reconcile(draft, reviews) {
  if (!draft.frozen) return draft
  const { batch, feedbackDigest } = draft.frozen
  const row = reviews.find(review => sameRef(review.ref, batch.ref))
  const outcome = batch.decision === 'approve' ? 'approved' : 'revision'
  if (!row || (row.decision ?? 'revise') !== (batch.decision ?? 'revise') || row.requestId !== batch.requestId ||
      row.outcome !== outcome || row.outerPending ||
      row.batchId !== batch.batchId || row.feedbackDigest !== feedbackDigest || !row.messageId || !row.queued || !row.admitted) return draft
  const comments = draft.comments.filter(comment => !batch.comments.some(sent =>
    sent.id === comment.id && sent.body === comment.body && sent.range.start === comment.range.start && sent.range.end === comment.range.end))
  const instruction = draft.instruction === batch.instruction ? '' : draft.instruction
  if (!comments.length && !instruction.trim()) return null
  return { id: draft.id, ref: draft.ref, version: draft.version + 1, comments, instruction }
}

export function emptyDraft(ref) {
  return { id: crypto.randomUUID(), ref, version: 0, comments: [], instruction: '' }
}

export function hasFeedback(draft) {
  return draft.comments.length > 0 || draft.instruction.trim() !== ''
}

export function createDraftWriter(store, initial) {
  let saved = initial
  let writing = Promise.resolve()
  return ({ comments, instruction }) => {
    writing = writing.then(async () => {
      saved = await store.save({ ...saved, comments, instruction })
      return saved
    })
    return writing
  }
}

export function createDraftStore({ host, principal, workspace, sessionId }, factory) {
  const key = [host, principal, workspace, sessionId]
  const listeners = new Set()
  let drafts = null
  let db
  let closed = false
  let failed = false
  let tail = Promise.resolve()

  function transaction(update) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('sessions', 'readwrite')
      const table = tx.objectStore('sessions')
      const get = table.get(key)
      let output
      tx.oncomplete = () => resolve(output)
      tx.onabort = () => reject(tx.error)
      get.onsuccess = () => {
        try {
          if (get.result && get.result.schema_version !== 1) throw new Error('Unsupported draft version')
          const items = get.result?.items ?? []
          try {
            output = update(items)
          } catch (error) {
            if (!(error instanceof Conflict)) throw error
            // Publish the competing tab's snapshot even when this write loses.
            output = { items, conflict: error }
          }
          if (output.items !== items) {
            if (output.items.length) table.put({ schema_version: 1, items: output.items }, key)
            else table.delete(key)
          }
        } catch (error) {
          reject(error)
          tx.abort()
        }
      }
    })
  }

  // An I/O failure must not overwrite the durable copy, nor authorize a clean approval over unread drafts.
  async function commit(update) {
    let output
    if (db) {
      try { output = await transaction(update) } catch {
        db.close()
        db = undefined
        failed = true
        drafts = [...(drafts ?? [])]
      }
    }
    output ??= update(drafts ?? [])
    drafts = output.items
    for (const notify of listeners) notify()
    if (output.conflict) throw output.conflict
    return output.value
  }

  function schedule(update) {
    const work = tail.then(() => commit(update))
    tail = work.then(() => {}, () => {})
    return work
  }

  function write(draft, batch) {
    return schedule(items => {
      if (draft.ref.sessionId !== sessionId) throw new Conflict('Different session')
      const current = items.find(item => item.id === draft.id)
      const copies = items.filter(item => sameRef(item.ref, draft.ref))
      const stale = current ? current.version !== draft.version : draft.version !== 0 || copies.length > 0
      if (batch && (stale || copies.length !== 1 || current?.frozen || !sameRef(draft.ref, batch.ref))) {
        throw new Conflict('Review the local copies before sending')
      }
      if (!batch && !draft.frozen && !hasFeedback(draft)) {
        const next = current && !stale ? items.filter(item => item !== current) : items
        return { items: next, value: emptyDraft(draft.ref) }
      }
      const saved = { ...draft, version: draft.version + 1 }
      if (stale) saved.id = crypto.randomUUID()
      if (batch) saved.frozen = { batch, feedbackDigest: digest(feedbackText(batch)) }
      const others = items.filter(item => item.id !== saved.id)
      return { items: [...others, saved], value: saved }
    })
  }

  const store = {
    get persistent() { return Boolean(db) },
    get failed() { return failed },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    snapshot: () => drafts,
    save: draft => write(draft),
    freeze: (draft, batch) => write(draft, batch),
    restore: frozen => schedule(items => {
      const next = items.map(item => {
        if (item.id !== frozen.id || item.frozen?.batch.batchId !== frozen.frozen.batch.batchId) return item
        const restored = { ...item, version: item.version + 1 }
        delete restored.frozen
        return restored
      })
      return { items: next }
    }),
    reconcile: reviews => schedule(items => {
      const next = items.map(draft => reconcile(draft, reviews))
      return { items: next.every((draft, i) => draft === items[i]) ? items : next.filter(Boolean) }
    }),
    checkClean: (ref, action = 'approve') => schedule(items => ({ items,
      value: (Boolean(db) || action === 'revise') && !items.some(item => sameRef(item.ref, ref) && (hasFeedback(item) || item.frozen)),
    })),
    remove: draft => schedule(items => {
      if (!items.some(item => item.id === draft.id && item.version === draft.version)) throw new Conflict('Draft changed')
      return { items: items.filter(item => item.id !== draft.id) }
    }),
    close() { closed = true; listeners.clear(); void tail.then(() => db?.close()) },
  }
  tail = (async () => {
    if (key.every(part => typeof part === 'string' && part.length)) {
      try { db = await openDatabase(factory ?? globalThis.indexedDB) } catch { failed = true }
    }
    if (closed) { db?.close(); return }
    await commit(items => ({ items }))
  })()
  return store
}

class Conflict extends Error {}
