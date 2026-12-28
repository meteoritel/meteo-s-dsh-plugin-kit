import { anchorAt, encodeAnswer, normalizePlan, planRef, requestOf, sameRef, validateBatch } from '../protocol.js'
import { createDraftStore, createDraftWriter, emptyDraft, hasFeedback } from './drafts.js'
import { createViewer } from './viewer.js'
import { styles } from './styles.js'
import zh from '../locale/zh.json' with { type: 'json' }
import en from '../locale/en.json' with { type: 'json' }

const submitted = new WeakSet()

function live(pending) {
  const snapshot = pending.getSnapshot()
  return snapshot.state === 'open' && snapshot.channel === 'waterfall' && snapshot.closed === false
}

export function selectReview({ sessionId, session, pendingInteraction: pending }) {
  if (!sessionId || session?.sessionId !== sessionId || session.openState !== 'open' || session.removed || session.subagent ||
      pending?.sessionId !== sessionId || pending.kind !== 'question' || pending.dismissal !== 'cancel' ||
      pending.review !== undefined || pending.callId !== undefined || !requestOf(pending.questions)) return null
  if (!['getSnapshot', 'subscribe', 'answer', 'dismiss'].every(name => typeof pending[name] === 'function')) return null
  return live(pending) ? pending : null
}

export function reviewOf(pending) {
  const { detail, intent } = pending.questions[0]
  return { source: normalizePlan(detail), ref: planRef(pending.sessionId, intent.callId, detail), requestId: requestOf(pending.questions) }
}

// Once the waterfall has been called even a rejected promise cannot prove non-delivery.
export async function submitReview({ pending, review, store, action, draft, current }) {
  if (submitted.has(pending)) return 'busy'
  const valid = () => current() && live(pending) && pending.sessionId === review.ref.sessionId &&
    requestOf(pending.questions) === review.requestId && pending.questions[0].intent.callId === review.ref.callId &&
    normalizePlan(pending.questions[0].detail) === review.source
  if (!valid()) return 'expired'
  submitted.add(pending)
  let attempted = false
  try {
    let batch
    let frozen
    if (action !== 'cancel') {
      if (draft.frozen || !sameRef(draft.ref, review.ref)) return 'conflict'
      if (hasFeedback(draft)) {
        if (action === 'approve' && !store.persistent) return 'conflict'
        try {
          batch = validateBatch({ v: 1, batchId: crypto.randomUUID(), requestId: review.requestId, ref: draft.ref,
            decision: action, comments: draft.comments, ...draft.instruction.trim() && { instruction: draft.instruction } }, review, action)
        } catch { return 'invalid' }
        frozen = await store.freeze(draft, batch)
      } else if (!await store.checkClean(review.ref, action)) return 'conflict'
    }
    if (!valid()) {
      if (frozen) await store.restore(frozen)
      return 'expired'
    }
    attempted = true
    if (action === 'cancel') await pending.dismiss()
    else await pending.answer(encodeAnswer(review.requestId, action, batch))
    return 'sent'
  } catch {
    return attempted ? 'unknown' : 'conflict'
  } finally {
    if (!attempted) submitted.delete(pending)
  }
}

export function reviewStatus(t, row, waiting = false) {
  const progress = row?.admitted ? 'admitted' : row?.queued ? 'queued' : 'noDelivery'
  const outcome = waiting ? 'waiting' : row?.outcome ?? 'unconfirmed'
  return [t(outcome), row?.outerPending && t('outerPending'), t(progress)].filter(Boolean).join(' · ')
}

function currentMode(t, plan) {
  if (!plan) return t('noMode')
  const mode = plan.active ? 'active' : 'inactive'
  const target = plan.active ? 'leaving' : 'entering'
  return `${t('currentMode')}${t(plan.pending ? target : mode)}`
}

export function verifiedSource(ref, resource) {
  if (resource?.callId !== ref.callId || typeof resource.markdown !== 'string') return null
  if (!sameRef(ref, planRef(ref.sessionId, resource.callId, resource.markdown))) return null
  return normalizePlan(resource.markdown)
}

function validPrevious(comment, ref, source) {
  if (!sameRef(comment.ref, ref)) return false
  try {
    const anchor = anchorAt(source, comment.range.start, comment.range.end)
    return anchor.quote === comment.quote && anchor.prefix === comment.prefix && anchor.suffix === comment.suffix &&
      Object.keys(anchor.range).every(field => anchor.range[field] === comment.range[field])
  } catch { return false }
}

export function installPlan(ctx, React) {
  const { createElement: h, useState, useMemo, useEffect, useLayoutEffect, useRef, useSyncExternalStore } = React
  const Viewer = createViewer(React)
  const stores = new Map()
  const deliveries = new WeakMap()
  const connected = new Set()
  let generation = 0
  const subscribe = listener => { connected.add(listener); return () => connected.delete(listener) }
  const getGeneration = () => generation
  ctx.on('connection/reset', () => {
    generation++
    for (const notify of connected) notify()
  })
  const locale = 'meteo-plan'
  ctx.effect(() => ctx.locale.register(locale, { zh: zh.ui, en: en.ui }))
  ctx.effect(() => () => {
    for (const store of stores.values()) store.close()
    stores.clear()
    connected.clear()
  })

  function Session(props) {
    const { sessionId, matched, t } = props
    const cwd = props.useSession(s => s.cwd)
    const available = props.useSession(s => s.sessionId === sessionId && !s.removed && !s.subagent && s.openState === 'open')
    const writable = props.useAccess('session/prompt')
    const globalAccess = props.useRemoteAccess('session/prompt')
    const baseline = globalThis.__DSH_REMOTE_ACCESS__
    const owner = globalAccess && baseline?.type === 'baseline' && baseline.owner === true
    const view = props.useProjection('meteoPlanReview')
    const plan = props.useProjection('plan')
    const origin = globalThis.location.origin === 'null' ? undefined : globalThis.location.origin
    const identified = Boolean(origin && owner && cwd)
    const key = JSON.stringify([origin, owner, cwd, sessionId])
    const [binding, bind] = useState(null)
    useEffect(() => {
      if (!available || !writable || (!identified && !matched)) return
      if (matched && !deliveries.has(matched)) deliveries.set(matched, { generation })
      const partition = { host: origin, principal: owner ? 'owner' : undefined, workspace: cwd, sessionId }
      if (identified) {
        if (!stores.has(key)) stores.set(key, createDraftStore(partition))
        bind({ key, matched, store: stores.get(key) })
      } else {
        // An unidentified reviewer must not share an anonymous cache with the next delivery.
        const delivery = deliveries.get(matched)
        if (delivery.key !== key) {
          delivery.key = key
          delivery.store = createDraftStore(partition)
        }
        bind({ key, matched, store: delivery.store })
      }
    }, [key, available, writable, identified, matched])
    if (!available || !writable || (!identified && !matched)) return null
    if (binding?.key !== key || binding.matched !== matched) return matched ? h('p', { role: 'status' }, t('loading')) : null
    return h(Workspace, { ...props, key, store: binding.store, view, plan })
  }

  function Workspace(props) {
    const { store, view, matched, t } = props
    const drafts = useSyncExternalStore(store.subscribe, store.snapshot)
    const connection = useSyncExternalStore(subscribe, getGeneration)
    const review = useMemo(() => matched && reviewOf(matched), [matched])
    useEffect(() => {
      if (view) void store.reconcile(view.reviews)
    }, [view, store, connection])
    if (!drafts) return matched ? h('p', { role: 'status' }, t('loading')) : null
    const rows = view?.reviews.filter(row => row.requestId || drafts.some(d => sameRef(d.ref, row.ref))) ?? []
    if (!matched && !rows.length && !drafts.length) return null
    return h('section', { className: 'meteo-plan', 'aria-label': t('title'), onKeyDown: event => event.stopPropagation() },
      h('style', null, styles),
      !store.persistent && h('p', { className: 'mp-notice', role: 'status' }, t(store.failed ? 'storageFailed' : 'memory')),
      matched && h(Card, { ...props, key: review.requestId, review, drafts, connection }),
      (rows.length || drafts.length) > 0 && h(History, { ...props, rows, drafts, review }))
  }

  function Card(props) {
    const { matched, review, drafts, view, plan, t, store } = props
    const snapshot = useSyncExternalStore(matched.subscribe, matched.getSnapshot)
    const [expanded, expand] = useState(true)
    const [message, report] = useState('')
    const [editing, edit] = useState(null)
    const [previousId, choose] = useState('')
    const mounted = useRef(null)
    const writer = useRef(null)
    const toggle = useRef(null)
    const blank = useMemo(() => emptyDraft(review.ref), [review, drafts])
    const copies = drafts.filter(d => sameRef(d.ref, review.ref))
    const draft = editing ?? copies[0] ?? blank
    const row = view?.reviews.find(item => sameRef(item.ref, review.ref))
    const prior = drafts.filter(d => !sameRef(d.ref, review.ref) && d.comments.length && !d.frozen)
    const previous = prior.find(d => d.id === previousId)
    const settled = Boolean(row && (row.outcome !== 'submitted' || row.queued))
    const closed = snapshot.closed || snapshot.state !== 'open' || snapshot.channel !== 'waterfall' ||
      deliveries.get(matched).generation !== props.connection || settled
    const locked = closed || submitted.has(matched) || message === 'sending'
    const frozen = copies.some(copy => copy.frozen)
    const conflict = copies.length > 1 || frozen
    const readOnly = locked || conflict
    const dirty = hasFeedback(draft)
    const incomplete = draft.comments.some(comment => !comment.body.trim())
    useLayoutEffect(() => {
      mounted.current = { matched, closed }
      return () => { mounted.current = null }
    }, [matched, closed])

    function change(fields) {
      if (readOnly) return
      const latest = { ...draft, ...fields }
      edit(latest)
      report('')
      writer.current ??= createDraftWriter(store, draft)
      writer.current(latest).then(() => {
        edit(current => current === latest ? null : current)
      }, () => report('conflict'))
    }
    useLayoutEffect(() => {
      if (!editing) writer.current = null
    }, [editing])

    async function send(action) {
      if (locked || (action !== 'cancel' && (editing || conflict || incomplete))) return
      report('sending')
      const result = await submitReview({ pending: matched, review, store, action, draft,
        current: () => mounted.current?.matched === matched && !mounted.current.closed && deliveries.get(matched).generation === generation })
      if (mounted.current?.matched === matched) report(result)
    }

    function reader(source) {
      const validated = source !== null ? previous.comments.filter(c => validPrevious(c, previous.ref, source)) : []
      return h(Viewer, { source: review.source, planRef: review.ref, comments: draft.comments, readOnly, t,
        previous: readOnly ? [] : validated, onChange: comments => change({ comments }),
        onQuote: text => props.inputActions.insertQuote(text) })
    }
    const title = review.source.trim().split('\n', 1)[0].replace(/^#\s+/, '')
    return h('section', { className: 'mp-review-card' },
      h('header', { className: 'mp-card-header' },
        h('div', { className: 'mp-card-heading' },
          h('span', { className: 'mp-kicker' }, t('title')),
          h('h2', { className: 'mp-card-title' }, title),
          h('span', { className: 'mp-comment-count' }, `${draft.comments.length} ${t('comments')}`)),
        h('button', { type: 'button', className: 'mp-collapse', ref: toggle, 'aria-expanded': expanded,
          onClick: () => expand(!expanded) }, t(expanded ? 'collapse' : 'expand'))),
      h('div', { className: 'mp-status-line', role: 'status' },
        h('span', { className: 'mp-status-dot' }),
        h('span', null, reviewStatus(t, row, !closed && !submitted.has(matched))),
        h('span', { className: 'mp-status-divider' }, '·'),
        h('span', null, currentMode(t, plan))),
      expanded && h('div', { className: 'mp-card-content', onKeyDown: event => {
        if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
          expand(false); toggle.current.focus()
        }
      } },
        prior.length > 0 && !readOnly && h('label', { className: 'mp-previous-select' }, t('previous'),
          h('select', { value: previousId, onChange: e => choose(e.target.value) },
            h('option', { value: '' }, t('choose')),
            prior.map(item => h('option', { key: item.id, value: item.id }, `${item.ref.callId} · ${item.comments.length}`)))),
        h('div', { className: 'mp-document' },
          previous ? h(Resource, { ...props, target: previous.ref, render: reader }) : reader(null)),
        !conflict && h('label', { className: 'mp-feedback' },
          h('span', { className: 'mp-feedback-label' }, t('instruction')),
          h('textarea', { rows: 2, value: draft.instruction, readOnly, 'aria-label': t('instruction'),
            placeholder: t('instruction'), onChange: event => change({ instruction: event.target.value }) })),
        conflict && h('p', { className: 'mp-error', role: 'alert' }, t(frozen ? 'frozen' : 'copies')),
        incomplete && !readOnly && h('p', { className: 'mp-inline-notice', role: 'status' }, t('emptyComment')),
        dirty && !conflict && h('p', { className: 'mp-privacy' }, t('privacy'))),
      h('footer', { className: 'mp-actions' },
        h('button', { type: 'button', className: 'mp-button mp-button-quiet', disabled: locked, onClick: () => send('cancel') },
          t('cancel')),
        !conflict && h('button', { type: 'button', className: 'mp-button mp-button-secondary',
          disabled: locked || !!editing || incomplete, onClick: () => send('revise') }, t(dirty ? 'send' : 'revise')),
        !conflict && store.persistent && h('button', { type: 'button', className: 'mp-button mp-button-primary',
          disabled: locked || !!editing || incomplete, onClick: () => send('approve') }, t(dirty ? 'approveWithFeedback' : 'approve'))),
      (closed || message) && h('p', { className: 'mp-delivery-status', role: 'status' },
        t(closed && !submitted.has(matched) ? 'expired' : message || 'busy')))
  }

  function Resource({ target, sessionId, useResource, render, t }) {
    const resource = useResource(`dsh-resource://plan/${encodeURIComponent(sessionId)}/${encodeURIComponent(target.callId)}`)
    const source = target.sessionId === sessionId ? verifiedSource(target, resource.value) : null
    const loading = !resource.value && !['none', 'failed'].includes(resource.status)
    return h(React.Fragment, null,
      source === null && h('p', { role: 'status' }, t(loading ? 'loading' : 'unavailable')), render(source))
  }

  function History(props) {
    const { rows, review, drafts, store, plan, t } = props
    const [open, show] = useState(null)
    const [confirm, ask] = useState(null)
    const [error, report] = useState(false)
    const entries = rows.map(row => ({ ref: row.ref, row }))
    for (const { ref } of drafts) {
      if (!entries.some(entry => sameRef(entry.ref, ref))) entries.push({ ref })
    }
    async function remove(draft) {
      if (confirm !== draft) { ask(draft); return }
      try { await store.remove(draft); report(false) } catch { report(true) }
      ask(null)
    }
    return h('details', { className: 'mp-history' },
      h('summary', null, `${t('history')} · ${t('comments')} ${drafts.reduce((n, d) => n + d.comments.length, 0)}`),
      !review && h('small', { className: 'mp-history-mode' }, currentMode(t, plan)),
      error && h('p', { className: 'mp-error', role: 'alert' }, t('conflict')),
      entries.reverse().map(({ ref, row }) => {
        const copies = drafts.filter(draft => sameRef(draft.ref, ref))
        const liveCopy = review && sameRef(review.ref, ref)
        const id = JSON.stringify([ref.callId, ref.revision])
        return h('section', { className: 'mp-history-entry', key: id },
          h('button', { type: 'button', className: 'mp-history-toggle', onClick: () => show(open === id ? null : id),
            'aria-expanded': open === id },
            `${row ? '#' + row.seq : ref.callId} · ${ref.revision.slice(0, 8)} · ${reviewStatus(t, row)}`),
          copies.length > 0 && !liveCopy && h('p', { className: 'mp-history-note' },
            t(row?.outcome && row.outcome !== 'submitted' ? 'unconfirmedLocal' : 'local')),
          open === id && h(Resource, { ...props, target: ref, render: source => source !== null &&
            h(Viewer, { source, planRef: ref, comments: copies.flatMap(d => d.comments.map(c => ({ ...c, id: d.id + c.id }))),
              t, readOnly: true }) }),
          copies.map((draft, i) => h('div', { className: 'mp-history-draft', key: draft.id },
            h('strong', null, `${t(draft.frozen ? 'frozen' : 'local')} ${i + 1}`),
            draft.comments.map(c => h('p', { key: c.id, title: c.quote }, `L${c.range.startLine} · ${c.body}`)),
            draft.instruction && h('p', null, draft.instruction),
            (!liveCopy || (copies.length > 1 && !draft.frozen)) && h('button', { type: 'button', className: 'mp-button mp-button-quiet',
              onClick: () => remove(draft) },
              t(confirm === draft ? 'confirmDelete' : 'clear')))))
      }))
  }

  ctx.slots.inject('conversation.composer', () => ctx.slots.register({
    name: 'conversation.composer', priority: -0.5, locale, select: selectReview,
  }, Session))
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock', id: 'meteo-plan-comments', order: 30, locale,
  }, Session))
}
