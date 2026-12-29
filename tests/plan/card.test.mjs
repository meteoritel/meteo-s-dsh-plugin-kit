import assert from 'node:assert/strict'
import test from 'node:test'
import { installPlan } from '../../components/plan/client/card.js'
import { createElement, textOf } from './elements.mjs'

const React = {
  Fragment: Symbol('Fragment'),
  createElement,
  useState(value) { return [typeof value === 'function' ? value() : value, () => {}] },
  useEffect() {},
  useSyncExternalStore(_subscribe, snapshot) { return snapshot() },
}

function loadSlots() {
  let turnTail
  let tab
  let navigation
  let menu
  const notifications = []
  const revealed = []
  installPlan({
    effect(callback) { callback() },
    on() {},
    locale: { register() { return () => {} }, bind() { return key => key } },
    inject(_keys, install) {
      install({
        contextMenus: {
          register(provider) { menu = provider; return () => {} },
          opener: { getSnapshot: () => null, subscribe: () => () => {} },
          notify(...args) { notifications.push(args) },
        },
        remote: { desktopFiles: { async open(request) { revealed.push(request); return { ok: true } } } },
        sidebarRightTabs: { register() { return () => {} } },
        sidebarRight: { openContent(kind, params, options) { navigation = { kind, params, ...options } } },
        effect(callback) { callback() },
        slots: {
          inject(_name, callback) { callback() },
          register(options, component) {
            if (options.name === 'conversation.chat.turnTail') turnTail = component
            if (options.name === 'sidebar.right.pane.tab') tab = component
            return () => {}
          },
        },
      })
    },
  }, React)
  return { TurnTail: turnTail, Tab: tab, useTabInfo: () => ({ tab: { navigation } }), menu, notifications, revealed }
}

const { TurnTail, Tab, useTabInfo } = loadSlots()
const view = { planId: crypto.randomUUID(), phase: 'pending_approval', queued: null, turn: 1, title: 'Plan', previous: {} }
const props = {
  turn: { turn: 1 }, sessionId: 's', useProjection: () => view, useAccess: () => true, t: key => key,
  useContextMenu: () => ({ getTriggerProps: target => ({ onContextMenu: () => target, onKeyDown: () => target }) }),
}

test('card gestures capture the historical plan and distinguish reveal, path and file clipboard actions', async t => {
  const { TurnTail, menu, notifications, revealed } = loadSlots()
  const previous = { ...view, phase: 'execution_ended' }
  const current = { ...view, turn: 2, planId: crypto.randomUUID(), previous: { 1: previous } }
  const card = TurnTail({ ...props, useProjection: () => current })
  const target = card.props.onContextMenu()
  assert.deepEqual(card.props.onKeyDown(), target)
  assert.deepEqual(target, { kind: menu.target, value: { sessionId: 's', planId: previous.planId } })
  const path = 'C:/plans/previous/plan.md'
  const requests = []
  let desktop = true
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/meteo-plan/api/file')
    const request = JSON.parse(init.body)
    requests.push(request)
    const result = request.action === 'fileInfo' ? { path, desktop } : { copied: true }
    return Response.json({ result })
  })
  const copied = []
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: text => copied.push(text) } })
  t.after(() => { delete navigator.clipboard })
  const actions = await menu.resolve(target.value, new AbortController().signal)
  assert.deepEqual(actions.map(item => item.id), ['reveal', 'copyPath', 'copyFile'])
  for (const action of actions) await action.run()
  assert.deepEqual(revealed, [{ path, action: 'reveal' }])
  assert.deepEqual(copied, [path])
  assert.deepEqual(requests, ['fileInfo', 'copyFile'].map(action => ({ action, ...target.value })))
  assert.deepEqual(notifications, [['copied', true], ['fileCopied', true]])
  desktop = false
  const offline = await menu.resolve(target.value, new AbortController().signal)
  assert.deepEqual(offline.map(item => Boolean(item.disabled)), [true, false, true])
})

test('opening the pending plan navigates to that session and plan', () => {
  const button = TurnTail(props)
  assert.equal(button.type, 'button')
  assert.equal(button.props['aria-label'], 'openPlan: Plan')
  assert.match(textOf(button), /Plan.*cardMeta.*open/)
  button.props.onClick()
  assert.deepEqual(useTabInfo().tab.navigation, {
    kind: 'meteo-plan-file', params: { sessionId: 's', planId: view.planId }, key: `s/${view.planId}`,
  })
})

test('approval keeps the card in the submitting turn, not the execution turn', () => {
  for (const change of [{ queued: crypto.randomUUID() }, { phase: 'approved_executing' }, { phase: 'execution_ended' }]) {
    const input = { ...props, useProjection: () => ({ ...view, ...change }) }
    assert.equal(TurnTail(input).props['aria-label'], 'openPlan: Plan')
    assert.equal(TurnTail({ ...input, turn: { turn: 2 } }), null)
  }
})

test('only submitted or approved plans are visible to an authorized session', () => {
  for (const phase of ['drafting', 'revision_requested', 'withdrawn']) {
    assert.equal(TurnTail({ ...props, useProjection: () => ({ ...view, phase }) }), null)
  }
  assert.equal(TurnTail({ ...props, useAccess: () => false }), null)
  assert.equal(TurnTail({ ...props, useProjection: () => undefined }), null)
})

test('a new plan does not replace the previous card or redirect its tab', () => {
  const previous = { planId: view.planId, turn: 1, title: 'Plan', phase: 'execution_ended' }
  const current = { ...view, planId: crypto.randomUUID(), title: 'Next', turn: 3, previous: { 1: previous } }
  const input = { ...props, useProjection: () => current, useTabInfo }
  const button = TurnTail(input)
  assert.equal(button.props['aria-label'], 'openPlan: Plan')
  assert.equal(TurnTail({ ...input, turn: { turn: 3 } }).props['aria-label'], 'openPlan: Next')
  button.props.onClick()
  assert.equal(useTabInfo().tab.navigation.key, `s/${view.planId}`)
  assert.match(textOf(Tab(input)), /execution_ended/)
  assert.equal(textOf(Tab({ ...input, sessionId: 'other' })), 'expired')
})
