import assert from 'node:assert/strict'
import test from 'node:test'
import { selectRunningSessions } from '../../components/running-sessions/client/index.js'

test('running shortcuts keep catalog order and identity, not workspaces or child sessions', () => {
  const session = { running: true, title: ' Same title ', retainedBy: {} }
  const byId = {
    first: { ...session, cwd: 'C:/one' },
    idle: { ...session, running: false },
    agent: { ...session, origin: 'subagent' },
    side: { ...session, origin: 'side' },
    archived: session,
    fork: { ...session, cwd: 'C:/two', parentId: 'first', retainedBy: { mainView: 1 } },
    unlisted: session,
  }
  const ids = ['fork', 'agent', 'first', 'idle', 'side', 'archived']
  assert.deepEqual(selectRunningSessions({ ids, byId, projectionsBySession: {} }, ['archived'], new Map()), [
    { id: 'fork', title: 'Same title', state: 'running', current: true },
    { id: 'first', title: 'Same title', state: 'running', current: false },
  ])
})

test('new, renamed and finished sessions follow the host without using directory-based display titles', () => {
  const session = { running: true, retainedBy: {}, displayTitle: 'workspace-name' }
  const rows = item => selectRunningSessions({ ids: ['id'], byId: { id: item }, projectionsBySession: {} }, [], new Map())
  assert.deepEqual(rows(session), [{ id: 'id', title: undefined, state: 'running', current: false }])
  assert.equal(rows({ ...session, title: 'Renamed' })[0].title, 'Renamed')
  assert.deepEqual(rows({ ...session, running: false }), [])
})

test('running children keep a single shortcut to their parent until work stops', () => {
  const list = {
    ids: ['parent'],
    byId: { parent: { running: false, retainedBy: {}, title: 'Parent' } },
    projectionsBySession: {
      parent: { values: { subagentCatalog: [{ id: 'agent' }] } },
    },
  }
  const statuses = new Map([['agent', { running: true }]])
  const shortcuts = () => selectRunningSessions(list, [], statuses)
  assert.deepEqual(shortcuts(), [{ id: 'parent', title: 'Parent', state: 'running', current: false }])
  statuses.set('parent', { running: true })
  assert.equal(shortcuts().length, 1)
  statuses.set('parent', { running: false })
  statuses.set('agent', { running: false })
  assert.deepEqual(shortcuts(), [])
})

test('only ordinary unread completions retain idle shortcuts, with running work taking precedence', () => {
  const list = {
    ids: ['parent'],
    byId: { parent: { title: 'Parent', retainedBy: {}, running: true } },
    projectionsBySession: { parent: { values: { subagentCatalog: [{ id: 'child' }] } } },
  }
  const unread = { running: false, completionUnread: true, completionFailed: false }
  const statuses = new Map([['parent', unread]])
  const rows = () => selectRunningSessions(list, [], statuses)
  assert.deepEqual(rows().map(row => row.state), ['unread'])
  assert.deepEqual(selectRunningSessions(list, ['parent'], statuses), [])
  statuses.set('child', { running: true })
  assert.deepEqual(rows().map(row => row.state), ['running'])
  statuses.set('child', unread)
  statuses.set('parent', { ...unread, completionFailed: true })
  assert.deepEqual(rows(), [])
  statuses.set('parent', { running: false, completionUnread: false })
  assert.deepEqual(rows(), [])
})
