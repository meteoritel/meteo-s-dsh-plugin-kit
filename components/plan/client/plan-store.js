import { postJson } from '../../../shared/client/http.js'
import { watchPageVisibility } from '../../../shared/client/visibility.js'
import { PLAN_API, PLAN_PHASES, relocate } from '../protocol.js'

const request = payload => postJson(PLAN_API, payload)

export function createPlanStore(identity, send = request, onRelease) {
  const listeners = new Set()
  let state = { saved: null, draft: null, saving: false, sending: false, error: '', conflict: false }
  let version = 0
  let debounce
  let attempt
  let loading
  let active
  let pendingFull = false
  let pendingLight = false
  let timer
  let stopVisibility
  let disposed = false
  let releaseScheduled = false

  function scheduleRelease() {
    if (releaseScheduled) return
    releaseScheduled = true
    queueMicrotask(() => {
      releaseScheduled = false
      if (!disposed && !listeners.size) onRelease?.()
    })
  }

  function visibleRefresh() {
    if (!disposed && !(typeof document !== 'undefined' && document.hidden)) void refresh(true)
  }

  function startWatching() {
    stopVisibility = watchPageVisibility(visibleRefresh)
    timer = setInterval(visibleRefresh, 15000)
  }

  function stopWatching() {
    clearInterval(timer)
    timer = undefined
    stopVisibility?.()
    stopVisibility = undefined
  }

  function publish(patch) {
    if (disposed) return
    state = { ...state, ...patch }
    for (const notify of listeners) notify()
  }

  function receive(saved, error = '') {
    const { draft, saved: base } = state
    if (!draft) {
      publish({ saved, error })
      return
    }
    const moved = base.revision !== saved.revision
    const conflict = state.conflict || moved || base.version !== saved.version || saved.phase !== PLAN_PHASES.pendingApproval
    const comments = moved ? draft.comments.map(comment => relocate(comment, saved.content)) : draft.comments
    if (conflict) clearTimeout(debounce)
    publish({ saved, draft: { ...draft, comments }, conflict, error: error || (conflict ? 'conflict' : '') })
  }

  function refresh(light = false) {
    if (disposed) return Promise.resolve()
    const sameGeneration = active && active.generation === version
    if (!light) {
      pendingLight = false
      if (!sameGeneration || active.light) pendingFull = true
    } else if (!pendingFull && !sameGeneration) {
      pendingLight = true
    }
    return drainRefresh()
  }

  function drainRefresh() {
    if (disposed || state.saving || state.sending) return Promise.resolve()
    if (loading) return loading
    loading = (async () => {
      try {
        while (!disposed && (pendingFull || pendingLight)) {
          if (state.saving || state.sending) break
          const light = !pendingFull
          pendingFull = false
          pendingLight = false
          const generation = version
          active = { light, generation }
          const { saved } = state
          const known = light && saved && !state.error && !saved.diverged && !saved.exitReady && saved.valid
            ? { revision: saved.revision, version: saved.version, phase: saved.phase, queued: saved.queued }
            : undefined
          try {
            const next = await send({ ...identity, action: 'snapshot', known })
            if (!disposed && generation === version && next) receive(next)
          } catch (error) {
            if (!disposed && generation === version) publish({ error: error.code || 'unavailable' })
          } finally {
            active = undefined
          }
        }
      } finally {
        active = undefined
        loading = undefined
      }
    })()
    return loading
  }

  async function save() {
    clearTimeout(debounce)
    const { draft, saved, saving, conflict } = state
    if (disposed || saving || conflict || !draft || !saved || saved.phase !== PLAN_PHASES.pendingApproval || saved.queued || !saved.valid) return
    if (draft.comments.some(item => !item.body.trim())) {
      publish({ error: 'emptyComment' })
      return
    }
    version++
    publish({ saving: true, error: '' })
    try {
      const feedback = await send({
        ...identity,
        action: 'save',
        feedback: draft,
        expectedVersion: saved.version,
        revision: saved.revision,
      })
      if (disposed) return
      const pending = state.draft === draft ? null : state.draft
      publish({ saved: { ...saved, ...feedback, revision: saved.revision }, draft: pending, saving: false })
      if (pending) return save()
      if (pendingFull || pendingLight) void drainRefresh()
    } catch (error) {
      if (disposed) return
      publish({ saving: false, error: error.code || 'unsaved' })
      if (error.latest) receive(error.latest, error.code)
    }
  }

  function change(fields) {
    const { saved, draft, sending } = state
    if (disposed || sending || !saved || saved.phase !== PLAN_PHASES.pendingApproval || saved.queued || !saved.valid) return
    clearTimeout(debounce)
    const previous = draft || saved
    const next = { comments: previous.comments, instruction: previous.instruction, ...fields }
    publish({ draft: next, error: state.conflict ? 'conflict' : '' })
    if (next.comments.length !== previous.comments.length) void save()
    else debounce = setTimeout(save, 350)
  }

  async function act(action) {
    const { saved, saving, draft, sending } = state
    if (disposed || sending || saving || draft || !saved || saved.queued) return
    if (action === 'retryExit') {
      if (!saved.exitReady) return
    } else if (saved.phase !== PLAN_PHASES.pendingApproval || !saved.valid || state.conflict) {
      return
    }
    const stamp = `${action}:${saved.revision}:${saved.version}`
    if (attempt?.stamp !== stamp) attempt = { stamp, requestId: crypto.randomUUID() }
    version++
    publish({ sending: true, error: '' })
    try {
      const fields = action === 'retryExit'
        ? {}
        : { requestId: attempt.requestId, revision: saved.revision, expectedVersion: saved.version }
      await send({ ...identity, action, ...fields })
      if (disposed) return
      publish({ sending: false })
      await refresh()
    } catch (error) {
      if (disposed) return
      publish({ sending: false, error: error.code || 'unknown' })
      if (error.latest) receive(error.latest, error.code)
    }
  }

  return {
    snapshot: () => state,
    subscribe(notify) {
      if (disposed) return () => {}
      const subscription = () => notify()
      listeners.add(subscription)
      if (listeners.size === 1) startWatching()
      return () => {
        if (!listeners.delete(subscription)) return
        if (!listeners.size) {
          stopWatching()
          scheduleRelease()
        }
      }
    },
    refresh,
    change,
    save,
    act,
    retry() {
      if (disposed || !state.saved || state.saved.phase !== PLAN_PHASES.pendingApproval || !state.saved.valid) return
      publish({ conflict: false })
      return save()
    },
    discard() {
      if (disposed) return
      clearTimeout(debounce)
      publish({ draft: null, error: '', conflict: false })
    },
    dispose() {
      if (disposed) return
      disposed = true
      stopWatching()
      clearTimeout(debounce)
      listeners.clear()
    },
  }
}
