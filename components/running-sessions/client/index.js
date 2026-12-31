import zh from '../locale/zh.json' with { type: 'json' }
import en from '../locale/en.json' with { type: 'json' }
import { styles } from './styles.js'

const locale = 'meteo-running-sessions'
const slot = 'sidebar.session.action'

export function selectRunningSessions({ ids, byId, projectionsBySession }, archivedIds, statuses) {
  const rows = []
  for (const id of ids) {
    const session = byId[id]
    if (session.origin === 'subagent' || session.origin === 'side') continue

    const status = statuses.get(id)
    const children = projectionsBySession[id]?.values.subagentCatalog
    const active = (status?.running ?? session.running)
      || children?.some(child => statuses.get(child.id)?.running ?? byId[child.id]?.running)
    const unread = status?.completionUnread && !status.completionFailed
    if (!active && !unread) continue
    if (archivedIds.includes(id)) continue

    rows.push({
      id,
      title: session.title?.trim(),
      state: active ? 'running' : 'unread',
      current: (session.retainedBy.mainView ?? 0) > 0,
    })
  }
  return rows
}

function sameRows(previous, next) {
  return previous.length === next.length && previous.every((row, i) => {
    const other = next[i]
    return row.id === other.id && row.title === other.title
      && row.current === other.current && row.state === other.state
  })
}

function createSidebarLayer(React, createPortal) {
  const { createElement: h, useLayoutEffect, useState } = React

  function RunningSessions({ useSessions, useWorkspaces, useSessionStatus, usePanelInfo, openSession, t }) {
    const conversationVisible = usePanelInfo(panel => panel.activePanelId === null)
    const statuses = useSessionStatus(snapshot => snapshot)
    const archived = useWorkspaces(snapshot => snapshot.archivedSessionIds)
    const rows = useSessions(list => selectRunningSessions(list, archived, statuses), sameRows)
    const [navigation, setNavigation] = useState(null)

    // The sidebar has no section slot between More and Workspaces. Its expanded
    // scrollport owns the navigation landmark; keep the shortcuts in that same flow.
    useLayoutEffect(() => {
      if (!rows.length || navigation?.isConnected) return
      setNavigation(document.querySelector('[data-sidebar-scrollport] :is(nav, [role="navigation"])'))
    })
    if (!navigation || !rows.length) return null

    return createPortal(h('section', { className: 'meteo-running', 'aria-label': t('title') },
      h('style', null, styles),
      h('div', { className: 'meteo-running-title' }, t('title')),
      rows.map(({ id, title, state, current }) => {
        const label = title || t('untitled')
        return h('button', {
          key: id, type: 'button', title: label,
          'data-state': state,
          'aria-label': state === 'unread' ? `${label} · ${t('unread')}` : label,
          'aria-current': (conversationVisible && current) || undefined,
          onClick: () => openSession(id),
        }, h('span', { dir: 'auto' }, label))
      }),
    ), navigation)
  }

  return function SidebarLayer({ children, wide, ...props }) {
    if (!wide) return children
    return h(React.Fragment, null, children, h(RunningSessions, props))
  }
}

// Only the bare package owns a Client bundle. Follow this component’s own Host
// row so disabling it removes just its sidebar layer, including its subscriptions.
function watchComponent(ctx, Layer) {
  let revision = 0
  let unmount
  async function refresh() {
    const request = ++revision
    const result = await ctx.remote.pluginInventory.list()
    if (request !== revision) return
    if (!result.ok) {
      console.warn('Running sessions: could not read component state', result.error)
      return
    }
    const enabled = result.value.entries.some(row =>
      row.moduleName === 'dsh-meteo-plugin-kit/running-sessions' && row.enabled)
    if (!enabled) {
      unmount?.()
      unmount = undefined
    } else if (!unmount) {
      unmount = ctx.slots.inject(slot, () => ctx.slots.register({
        name: slot, id: locale, locale,
        inject: () => ({ openSession: id => ctx.uiWorkspace.openSession(id) }),
      }, Layer))
    }
  }

  const unsubscribe = ctx.remote.$on('plugin-manager/changed', refresh)
  const disconnect = ctx.on('connection/reset', refresh)
  void refresh()
  return () => {
    revision++
    unsubscribe()
    disconnect()
    unmount?.()
  }
}

export function installRunningSessions(ctx, React, ReactDOM) {
  ctx.effect(() => ctx.locale.register(locale, { zh: zh.ui, en: en.ui }))
  ctx.inject(['remote', 'remote:pluginInventory', 'remoteAccess', 'uiWorkspace', 'uiSession:sessionStatus'], scope => {
    const Layer = createSidebarLayer(React, ReactDOM.createPortal)
    scope.remoteAccess.whenAccess('pluginInventory/list', () => watchComponent(scope, Layer))
  })
}
