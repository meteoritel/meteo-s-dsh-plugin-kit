import { createPlanStore } from './plan-store.js'
import { createViewer } from './viewer.js'
import { styles } from './styles.js'
import zh from '../locale/zh.json' with { type: 'json' }
import en from '../locale/en.json' with { type: 'json' }

const locale = 'meteo-plan'
const kind = 'meteo-plan-file'
const id = 'dsh-meteo-plugin-kit:plan'

export function installPlan(ctx, React) {
  const { createElement: h, useState, useEffect, useSyncExternalStore } = React
  const Viewer = createViewer(React)
  const stores = new Map()
  ctx.effect(() => ctx.locale.register(locale, { zh: zh.ui, en: en.ui }))
  ctx.on('connection/reset', () => {
    for (const store of stores.values()) void store.refresh()
  })
  ctx.effect(() => () => {
    for (const store of stores.values()) store.dispose()
    stores.clear()
  })

  function releaseStore(key, store) {
    if (stores.get(key) !== store) return
    stores.delete(key)
    store.dispose()
  }

  function usePlan(sessionId, view) {
    const key = `${sessionId}/${view.planId}`
    let store = stores.get(key)
    if (!store) {
      store = createPlanStore({ sessionId, planId: view.planId }, undefined, () => releaseStore(key, store))
      stores.set(key, store)
    }
    const state = useSyncExternalStore(store.subscribe, store.snapshot)
    useEffect(() => { void store.refresh() }, [store, view])
    return { store, ...state }
  }

  function Status({ plan, t }) {
    const { saved, draft, saving, sending, error } = plan
    const orphan = (draft || saved)?.comments.some(comment => comment.status === 'orphan')
    return h(React.Fragment, null,
      saved && !saved.valid && h('small', { role: 'alert' }, t('invalid')),
      saved?.diverged && h('small', { role: 'alert' }, t('diverged')),
      orphan && h('small', { role: 'alert' }, t('orphan')),
      draft && h('small', { role: 'status' }, t(saving ? 'saving' : 'unsaved')),
      sending && h('small', { role: 'status' }, t('sending')),
      saved?.queued && h('small', { role: 'status' }, t('queued')),
      error && h('small', { role: 'alert' }, t(Object.hasOwn(en.ui, error) ? error : 'unavailable')))
  }

  function Card({ sessionId, view, t, open }) {
    const plan = usePlan(sessionId, view)
    const { saved, store, error, sending, draft } = plan
    const [copyStatus, setCopyStatus] = useState('')
    const phase = saved?.phase ?? view.phase
    const pending = phase === 'pending_approval' && view.phase === phase
    const count = pending && saved ? saved.comments.length : 0
    const locked = !saved?.valid || saved.queued || sending || !!draft || !!view.queued ||
      saved.comments.some(item => item.status === 'orphan') || Boolean(error && error !== 'unknown')
    async function copy() {
      try {
        await navigator.clipboard.writeText(saved.path)
        setCopyStatus('copied')
      } catch {
        setCopyStatus('copyFailed')
      }
    }
    return h('section', { className: 'meteo-plan mp-review-card', 'aria-label': t('title') },
      h('style', null, styles),
      h('div', { className: 'mp-card-header' },
        h('button', { type: 'button', className: 'mp-card-title', onClick: () => open(false), title: saved?.path },
          h('span', { className: 'mp-md', 'aria-hidden': true }, 'M↓'), saved?.title || view.title),
        h('span', { className: 'mp-phase' }, t(phase)),
        count > 0 && h('button', { type: 'button', className: 'mp-bubble', onClick: () => open(true) },
          `${count} ${t(count === 1 ? 'commentOne' : 'comments')}`),
        pending && h(React.Fragment, null,
          h('button', { type: 'button', className: 'mp-button mp-button-secondary', disabled: locked,
            onClick: () => store.act('revise') }, t('revise')),
          h('button', { type: 'button', className: 'mp-button mp-button-primary', disabled: locked,
            onClick: () => store.act('approve') }, t('approve')))),
      h('div', { className: 'mp-status-line' },
        saved && h('details', { className: 'mp-path' }, h('summary', null, t('path')), h('code', null, saved.path)),
        saved && h('button', { type: 'button', onClick: copy }, t('copy')),
        copyStatus && h('small', { role: 'status' }, t(copyStatus)),
        h('button', { type: 'button', onClick: () => store.refresh() }, t('refresh')),
        saved?.exitReady && h('button', { type: 'button', disabled: sending, onClick: () => store.act('retryExit') }, t('retryExit')),
        h(Status, { plan, t })))
  }

  function TabBody({ sessionId, view, t, inputActions, focusComments }) {
    const plan = usePlan(sessionId, view)
    const { store, saved, draft, saving, conflict, sending } = plan
    const readOnly = !saved?.valid || view.phase !== 'pending_approval' || saved.phase !== view.phase ||
      Boolean(saved.queued || view.queued || sending)
    const feedback = readOnly ? saved : draft || saved
    const revising = saved?.phase === 'revision_requested'
    return h('section', { className: 'meteo-plan mp-tab', 'aria-label': t('title'), onKeyDown: event => event.stopPropagation() },
      h('style', null, styles),
      h('header', { className: 'mp-card-header' },
        h('strong', { className: 'mp-card-title' }, saved?.title || view.title),
        h('span', { className: 'mp-phase' }, t(saved?.phase ?? view.phase)),
        h('button', { type: 'button', onClick: () => store.refresh() }, t('refresh'))),
      h(Status, { plan, t }),
      !saved && !plan.error && h('p', { role: 'status' }, t('loading')),
      saved && h(React.Fragment, null,
        h(Viewer, { key: saved.revision, source: saved.content, t, focusComments, readOnly,
          comments: revising ? [] : feedback.comments, onChange: comments => store.change({ comments }),
          onQuote: text => inputActions.insertQuote(text) }),
        !revising && (!readOnly || feedback.instruction) && h('label', { className: 'mp-feedback' },
          h('span', { className: 'mp-feedback-label' }, t('instruction')),
          h('textarea', { maxLength: 2000, rows: 2, value: feedback.instruction, readOnly,
            onChange: event => store.change({ instruction: event.target.value }) })),
        !readOnly && h('small', null, t('privacy')),
        draft && !saving && h('div', { className: 'mp-selection-actions' },
          !readOnly && h('button', { type: 'button', onClick: store.retry }, t(conflict ? 'overwrite' : 'save')),
          h('button', { type: 'button', onClick: store.discard }, t('discard'))),
        draft && (conflict || readOnly) && h('details', { open: true },
          h('summary', null, t(readOnly ? 'unsaved' : 'serverCopy')),
          h('pre', null, (readOnly ? draft : saved).instruction),
          (readOnly ? draft : saved).comments.map(item => h('p', { key: item.id }, item.quote, ' · ', item.body))),
        saved.history.map(record => h('details', { key: record.requestId },
          h('summary', null, `${t('submitted')} · ${t(record.decision)} · ${record.revision.slice(0, 10)}`),
          h('p', null, record.instruction),
          record.comments.map(item => h('article', { key: item.id, className: 'mp-comment' },
            h('blockquote', null, item.quote), h('p', null, item.body)))))))
  }

  ctx.inject(['sidebarRightTabs', 'sidebarRight'], sidebar => {
    const translate = ctx.locale.bind(locale)
    sidebar.effect(() => sidebar.sidebarRightTabs.register({ id, kind, title: () => translate('title') }))
    sidebar.slots.inject('conversation.input.dock', () => sidebar.slots.register({
      name: 'conversation.input.dock', id, order: 30, locale,
    }, function Dock({ session, sessionId, useProjection, useAccess, t }) {
      const view = useProjection('meteoPlanFile')
      const writable = useAccess('session/prompt')
      if (!view?.planId || !writable || session.openState !== 'open' || session.removed || session.subagent) return null
      const open = focus => sidebar.sidebarRight.openContent(kind, {
        sessionId, planId: view.planId, focusComments: focus ? crypto.randomUUID() : null,
      }, { key: `${sessionId}/${view.planId}` })
      return h(Card, { sessionId, view, t, open, key: view.planId })
    }))
    sidebar.slots.inject('sidebar.right.pane.tab', () => sidebar.slots.register({
      name: 'sidebar.right.pane.tab', key: id, locale,
    }, function Tab({ sessionId, useTabInfo, useProjection, useAccess, inputActions, t }) {
      const { params } = useTabInfo().tab.navigation
      const view = useProjection('meteoPlanFile')
      const writable = useAccess('session/prompt')
      if (!view?.planId || !writable || params?.sessionId !== sessionId || params.planId !== view.planId) {
        return h('p', null, t('expired'))
      }
      return h(TabBody, { sessionId, view, t, inputActions, key: view.planId, focusComments: params.focusComments })
    }))
  })
}
