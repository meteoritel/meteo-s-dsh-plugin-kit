import assert from 'node:assert/strict'
import test from 'node:test'
import { installPlan } from '../../components/plan/client/card.js'

const React = {
  Fragment: Symbol('Fragment'),
  createElement(type, props, ...children) {
    return { type, props: { ...(props ?? {}), children: children.length === 1 ? children[0] : children } }
  },
  useState(value) { return [typeof value === 'function' ? value() : value, () => {}] },
  useEffect() {},
  useSyncExternalStore(_subscribe, snapshot) { return snapshot() },
}

function loadTurnTail() {
  let turnTail
  installPlan({
    effect(callback) { callback() },
    on() {},
    locale: { register() { return () => {} }, bind() { return key => key } },
    inject(_keys, install) {
      install({
        sidebarRightTabs: { register() { return () => {} } },
        sidebarRight: { openContent() { return () => {} } },
        effect(callback) { callback() },
        slots: {
          inject(_name, callback) { callback() },
          register(options, component) {
            if (options.name === 'conversation.chat.turnTail') turnTail = component
            return () => {}
          },
        },
      })
    },
  }, React)
  assert.ok(turnTail)
  return turnTail
}

const TurnTail = loadTurnTail()
const view = { planId: crypto.randomUUID(), phase: 'pending_approval', queued: null, turn: 1, title: 'Plan' }
const props = {
  turn: { turn: 1 }, sessionId: 's', useProjection: () => view, useAccess: () => true, t: key => key,
}

test('pending plan shows an entry card in the matching turn location', () => {
  const tree = TurnTail(props)
  assert.ok(tree)
  const rendered = tree.type(tree.props)
  const button = rendered.props.children[1]
  assert.equal(button.type, 'button')
  assert.equal(button.props.className, 'meteo-plan mp-entry')
  assert.equal(button.props['data-turn-card'], '')
  assert.equal(button.props['aria-label'], 'openPlan: Plan')
  assert.equal(button.props.children[2].props.children, 'open')
})

test('entry card stays hidden for other turns and once a decision is queued', () => {
  assert.equal(TurnTail({ ...props, turn: { turn: 2 } }), null)
  view.queued = crypto.randomUUID()
  assert.equal(TurnTail(props), null)
  view.queued = null
  view.phase = 'approved_executing'
  assert.equal(TurnTail(props), null)
})
