import { postJson } from '../../../shared/client/http.js'
import { useStyleSheet } from '../../../shared/client/styles.js'
import { PLAN_API, PLAN_LIMITS, PLAN_PHASES, PLAN_PROJECTION_KEY, planById } from '../protocol.js'
import { createPlanStore } from './plan-store.js'
import { createViewer } from './viewer.js'
import { styles } from './styles.js'
import zh from '../locale/zh.json' with { type: 'json' }
import en from '../locale/en.json' with { type: 'json' }

const locale = 'meteo-plan'
const kind = 'meteo-plan-file'
const id = 'dsh-meteo-plugin-kit:plan'
const VISIBLE_CARD_PHASES = new Set([
  PLAN_PHASES.pendingApproval,
  PLAN_PHASES.approvedExecuting,
  PLAN_PHASES.executionEnded,
])

export function installPlan(ctx, React) {
  const { createElement: h, useState, useEffect, useSyncExternalStore } = React
  const Viewer = createViewer(React)
  const stores = new Map()
  const visiblePlans = new Set()
  const visibilityListeners = new Set()

  function subscribeVisibility(listener) {
    visibilityListeners.add(listener)
    return () => visibilityListeners.delete(listener)
  }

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

  function Alerts({ plan, t }) {
    const { saved, draft, error } = plan
    const orphan = (draft || saved)?.comments.some(item => item.status === 'orphan')
    const messages = []
    if (saved && !saved.valid) messages.push(t('invalid'))
    if (saved?.diverged) messages.push(t('diverged'))
    if (orphan) messages.push(t('orphan'))
    if (error) messages.push(t(Object.hasOwn(en.ui, error) ? error : 'unavailable'))
    if (!messages.length) return null
    return h('div', { className: 'mp-alerts', role: 'alert' },
      messages.map((message, index) => h('p', { key: index }, message)))
  }

  function PendingCard({ sessionId, view, ...entry }) {
    const { saved } = usePlan(sessionId, view)
    return h(EntryCard, { ...entry, title: saved?.title || view.title })
  }

  function EntryCard({ title, t, open, target, useContextMenu, opener }) {
    useStyleSheet(React, locale, styles)
    const { getTriggerProps } = useContextMenu()
    const key = `${target.value.sessionId}/${target.value.planId}`
    const visible = useSyncExternalStore(subscribeVisibility, () => visiblePlans.has(key))
    const menuOpen = useSyncExternalStore(opener.subscribe, () => opener.getSnapshot() === key)
    return h('button', {
      ...getTriggerProps(target, {}, key),
      type: 'button',
      className: 'meteo-plan mp-entry',
      title: `${title} · ${t('fileMenuHint')}`,
      'aria-current': visible || undefined,
      'data-menu-open': menuOpen,
      'aria-label': `${t('openPlan')}: ${title}`,
      'data-turn-card': '',
      onClick: open,
    },
      h('span', { className: 'mp-entry-icon', 'aria-hidden': true },
        h('svg', { width: 26, height: 26, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
          strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6' }),
          h('path', { d: 'M7.5 17v-5l2.25 3 2.25-3v5m3.5-5v5m-1.6-1.6 1.6 1.6 1.6-1.6' }))),
      h('span', { className: 'mp-entry-body' },
        h('span', { className: 'mp-entry-title' }, title),
        h('span', { className: 'mp-entry-desc' }, t('cardMeta'))),
      h('span', { className: 'mp-entry-open' }, t('open')))
  }

  function History({ history, t }) {
    if (!history.length) return null
    return h('details', { className: 'mp-history' },
      h('summary', { className: 'mp-tool-button' }, t('history')),
      h('div', { className: 'mp-history-list' },
        history.map(record => h('details', { key: record.requestId, className: 'mp-history-item' },
          h('summary', null, `${t(record.decision)} · ${record.revision.slice(0, 10)}`),
          record.instruction && h('p', null, record.instruction),
          record.comments.map(item => h('article', { key: item.id, className: 'mp-comment' },
            h('blockquote', null, item.quote), h('p', null, item.body)))))))
  }

  function TabBody({ sessionId, view, t, inputActions }) {
    useStyleSheet(React, locale, styles)
    const plan = usePlan(sessionId, view)
    const { store, saved, draft, saving, conflict, sending, error } = plan
    const [copyState, setCopyState] = useState('')
    useEffect(() => {
      if (!copyState) return
      const timer = setTimeout(() => setCopyState(''), 1600)
      return () => clearTimeout(timer)
    }, [copyState])

    const phase = saved?.phase ?? view.phase
    const pending = phase === PLAN_PHASES.pendingApproval && view.phase === PLAN_PHASES.pendingApproval
    const readOnly = !saved?.valid || view.phase !== PLAN_PHASES.pendingApproval || saved?.phase !== view.phase
      || Boolean(saved?.queued || view.queued || sending)
    const feedback = readOnly ? saved : draft || saved
    const revising = saved?.phase === PLAN_PHASES.revisionRequested
    const awaiting = pending && !saved?.queued && !view.queued && !sending
    const orphan = Boolean((draft || saved)?.comments.some(item => item.status === 'orphan'))
    const locked = !saved?.valid || saved.queued || sending || !!draft || !!view.queued || orphan
      || Boolean(error && error !== 'unknown')
    const status = sending ? t('sending')
      : (saved?.queued || view.queued) ? t('queued')
        : (saving || draft) && !error ? t('saving') : ''

    async function copy() {
      try {
        await navigator.clipboard.writeText(saved.path)
        setCopyState('copied')
      } catch {
        setCopyState('copyFailed')
      }
    }

    const toolbarEnd = saved && h(React.Fragment, null,
      h(History, { history: saved.history, t }),
      h('button', { type: 'button', className: 'mp-tool-button', onClick: copy }, t(copyState || 'copy')),
      h('button', { type: 'button', className: 'mp-tool-button', onClick: () => store.refresh() }, t('refresh')))

    return h('section', { className: 'meteo-plan mp-tab', 'aria-label': t('title'), onKeyDown: event => event.stopPropagation() },
      h(Alerts, { plan, t }),
      !saved && !error && h('p', { className: 'mp-placeholder', role: 'status' }, t('loading')),
      saved && h(React.Fragment, null,
        h(Viewer, {
          key: saved.revision,
          source: saved.content,
          t,
          readOnly,
          comments: revising ? [] : feedback.comments,
          onChange: comments => store.change({ comments }),
          onQuote: text => inputActions.insertQuote(text),
          toolbarEnd,
        }),
        !revising && (!readOnly || feedback.instruction) && h('div', { className: 'mp-note-area' },
          h('textarea', {
            className: 'mp-note',
            maxLength: PLAN_LIMITS.maxTextLength,
            rows: 1,
            value: feedback.instruction,
            readOnly,
            placeholder: t('instruction'),
            'aria-label': t('instruction'),
            onChange: event => store.change({ instruction: event.target.value }),
          })),
        draft && !saving && (conflict || error || readOnly) && h('div', { className: 'mp-draft' },
          h('div', { className: 'mp-draft-actions' },
            !readOnly && h('button', {
              type: 'button',
              className: 'mp-button mp-button-outline',
              onClick: () => store.retry(),
            }, t(conflict ? 'overwrite' : 'save')),
            h('button', {
              type: 'button',
              className: 'mp-button mp-button-ghost',
              onClick: () => store.discard(),
            }, t('discard'))),
          (conflict || readOnly) && h('details', { className: 'mp-draft-compare' },
            h('summary', null, t(readOnly ? 'unsaved' : 'serverCopy')),
            h('pre', null, (readOnly ? draft : saved).instruction),
            (readOnly ? draft : saved).comments.map(item => h('p', { key: item.id }, item.quote, ' · ', item.body))))),
      h('footer', { className: 'mp-footer' },
        awaiting && h('div', { className: 'mp-footer-actions' },
          h('button', {
            type: 'button',
            className: 'mp-button mp-button-ghost',
            disabled: locked,
            onClick: () => store.act('revise'),
          }, t('revise')),
          h('button', {
            type: 'button',
            className: 'mp-button mp-button-primary',
            disabled: locked,
            onClick: () => store.act('approve'),
          }, t('approve'))),
        h('div', { className: 'mp-footer-status' },
          h('span', { className: 'mp-phase' }, t(phase)),
          status && h('span', { className: 'mp-state-note' }, status),
          saved?.exitReady && h('button', {
            type: 'button',
            className: 'mp-tool-button',
            disabled: sending,
            onClick: () => store.act('retryExit'),
          }, t('retryExit')))))
  }

  ctx.inject(['contextMenus', 'remote', 'remote:desktopFiles'], menu => {
    const t = ctx.locale.bind(locale)
    menu.effect(() => menu.contextMenus.register({
      id, target: kind, order: 100,
      async resolve({ sessionId, planId }, signal) {
        const { path, desktop } = await postJson(PLAN_API, { action: 'fileInfo', sessionId, planId }, { signal })
        return [
          {
            id: 'reveal', label: t('reveal'), icon: { key: 'open-in-app.reveal' },
            disabled: !desktop, failureLabel: t('revealFailed'),
            async run() {
              const result = await menu.remote.desktopFiles.open({ path, action: 'reveal' })
              if (!result.ok) throw result.error
            },
          },
          {
            id: 'copyPath', label: t('copyPath'), icon: { key: 'open-in-app.copy' }, failureLabel: t('copyFailed'),
            async run() {
              await navigator.clipboard.writeText(path)
              menu.contextMenus.notify(t('copied'), true)
            },
          },
          {
            id: 'copyFile', label: t('copyFile'), icon: { key: 'file-actions.copy' },
            disabled: !desktop, failureLabel: t('fileCopyFailed'),
            async run() {
              await postJson(PLAN_API, { action: 'copyFile', sessionId, planId })
              menu.contextMenus.notify(t('fileCopied'), true)
            },
          },
        ]
      },
    }))
  })

  ctx.inject(['sidebarRightTabs', 'sidebarRight', 'contextMenus'], sidebar => {
    const translate = ctx.locale.bind(locale)
    sidebar.effect(() => sidebar.sidebarRightTabs.register({ id, kind, title: () => translate('title') }))
    sidebar.slots.inject('conversation.chat.turnTail', () => sidebar.slots.register({
      name: 'conversation.chat.turnTail',
      id,
      locale,
    }, function TurnTail({ turn: turnLocation, sessionId, useProjection, useAccess, useContextMenu, t }) {
      const current = useProjection(PLAN_PROJECTION_KEY)
      const writable = useAccess('session/prompt')
      if (!current || !writable) return null
      const view = current.turn === turnLocation.turn ? current : current.previous[turnLocation.turn]
      if (!view?.planId || !VISIBLE_CARD_PHASES.has(view.phase)) return null
      const { planId } = view
      const target = { kind, value: { sessionId, planId } }
      const open = () => sidebar.sidebarRight.openContent(kind, target.value, { key: `${sessionId}/${planId}` })
      const entry = { key: planId, t, open, target, useContextMenu, opener: sidebar.contextMenus.opener }
      if (view.phase === PLAN_PHASES.pendingApproval) return h(PendingCard, { ...entry, sessionId, view })
      return h(EntryCard, { ...entry, title: view.title })
    }))
    sidebar.slots.inject('sidebar.right.pane.tab', () => sidebar.slots.register({
      name: 'sidebar.right.pane.tab',
      key: id,
      locale,
    }, function Tab({ sessionId, useTabInfo, useProjection, useAccess, inputActions, t }) {
      const { navigation: { params }, visible } = useTabInfo().tab
      const current = useProjection(PLAN_PROJECTION_KEY)
      const writable = useAccess('session/prompt')
      const view = current && params?.sessionId === sessionId && planById(current, params.planId)
      const key = visible && writable && view?.planId ? `${sessionId}/${view.planId}` : null
      useEffect(() => {
        if (!key) return
        visiblePlans.add(key)
        for (const notify of visibilityListeners) notify()
        return () => {
          visiblePlans.delete(key)
          for (const notify of visibilityListeners) notify()
        }
      }, [key])
      if (!writable || !view?.planId) {
        return h('p', { className: 'meteo-plan mp-placeholder' }, t('expired'))
      }
      return h(TabBody, { sessionId, view, t, inputActions, key: view.planId })
    }))
  })
}
