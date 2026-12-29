import { useStyleSheet } from '../../../shared/client/styles.js'
import { PANE_KEY, personaCommand, PROJECTION_KEY, SUPPORTED_PRESETS } from '../protocol.js'
import { resolvePersonaLibraryState } from './store.js'
import { styles } from './styles.js'

function formatUnsupportedHint(template) {
  return template.replace('{presets}', SUPPORTED_PRESETS.join(', '))
}

export function createPersonaPanel(React) {
  const h = React.createElement

  function renderChevron() {
    return h('svg', {
      'aria-hidden': true,
      width: '12',
      height: '12',
      viewBox: '0 0 12 12',
      fill: 'none',
      style: { color: 'var(--dsw-alias-label-secondary)', display: 'block', flexShrink: 0 },
    },
      h('path', {
        d: 'M4.5 2.5L8 6L4.5 9.5',
        stroke: 'currentColor',
        strokeWidth: '1.3',
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
    )
  }

  function PersonaMenuItem(props) {
    useStyleSheet(React, 'meteo-persona', styles)
    const view = props.useProjection(PROJECTION_KEY)
    const isSubagent = props.useSession(session => Boolean(session.subagent))
    const title = props.t('title')
    let rightText = props.t('off')
    if (!view) rightText = props.t('loading')
    else if (!view.supported) rightText = props.t('unsupported')
    else if (isSubagent) rightText = props.t('followsRoot')
    else if (view.enabled) rightText = props.t('on')

    return h('div', { className: 'meteo-persona' },
      h('button', {
        type: 'button',
        role: 'menuitem',
        'data-model-menu-pane': PANE_KEY,
        disabled: props.locked,
        className: 'mpe-row mpe-row-menu',
        onClick: () => {
          if (props.locked) return
          props.openPane({ key: PANE_KEY, title })
        },
      },
        h('span', { style: { whiteSpace: 'nowrap' } }, title),
        h('span', { style: { alignItems: 'center', display: 'flex', flexShrink: 0, gap: '4px' } },
          h('span', {
            style: { color: 'var(--dsw-alias-label-secondary)', fontSize: '13px', lineHeight: '20px', whiteSpace: 'nowrap' },
          }, rightText),
          renderChevron(),
        ),
      ),
    )
  }

  function PersonaPane(props) {
    useStyleSheet(React, 'meteo-persona', styles)
    const { store } = props
    const view = props.useProjection(PROJECTION_KEY)
    const isSubagent = props.useSession(session => Boolean(session.subagent))
    const library = React.useSyncExternalStore(store.subscribeLibrary, store.getLibrarySnapshot)
    const [busy, setBusy] = React.useState(false)
    const initialFocus = React.useRef(null)

    React.useEffect(() => {
      initialFocus.current?.focus()
      store.refreshLibrary().catch(() => {})
    }, [store])

    const run = line => {
      if (busy || props.locked) return
      setBusy(true)
      props.runCommand(line)
        .catch(error => {
          const message = error && error.message ? error.message : String(error)
          props.reportFailure(message)
        })
        .finally(() => {
          setBusy(false)
        })
    }

    if (!view) {
      return h('div', { className: 'meteo-persona', style: { padding: '6px 8px', width: '100%' } },
        h('span', { className: 'mpe-muted' }, props.t('loading')),
      )
    }

    const resolution = isSubagent ? null : resolvePersonaLibraryState(view, library.personas)
    const libraryReady = library.status === 'ready' || library.personas.length > 0
    const disabled = props.locked || busy || !view.supported

    const controls = [
      h('button', {
        key: 'editor',
        ref: isSubagent ? initialFocus : null,
        type: 'button',
        role: 'menuitem',
        className: 'mpe-row mpe-row-pane',
        disabled: props.locked || !libraryReady,
        onClick: () => {
          if (props.locked || !libraryReady) return
          store.openEditor(resolution?.effectivePersonaId ?? null)
        },
      },
        h('span', { style: { alignItems: 'center', display: 'flex', gap: '6px' } },
          h('svg', {
            'aria-hidden': true,
            width: '13',
            height: '13',
            viewBox: '0 0 16 16',
            fill: 'none',
            style: { display: 'block', flexShrink: 0 },
          },
            h('path', {
              d: 'M11.3 2.7l2 2L6 12H4v-2l7.3-7.3z',
              stroke: 'currentColor',
              strokeWidth: '1.2',
              strokeLinejoin: 'round',
            }),
          ),
          h('span', null, props.t('editorEntry')),
        ),
        renderChevron(),
      ),
    ]

    if (!isSubagent) {
      controls.push(h('button', {
        key: 'switch',
        ref: initialFocus,
        type: 'button',
        role: 'switch',
        'aria-checked': view.enabled,
        disabled,
        className: 'mpe-row mpe-row-pane',
        onClick: () => run(view.enabled ? personaCommand.off() : personaCommand.on()),
      },
        h('span', { style: { lineHeight: '18px' } }, props.t('toggleLabel')),
        h('span', { 'aria-hidden': true, className: view.enabled ? 'mpe-switch is-on' : 'mpe-switch' },
          h('span', { className: 'mpe-switch-knob' }),
        ),
      ))
    }

    if (!view.supported || isSubagent) {
      const hintText = view.supported
        ? props.t('followsRootHint')
        : formatUnsupportedHint(props.t('unsupportedHint'))
      controls.push(h('div', { key: 'hint', className: 'mpe-muted', style: { padding: '2px 8px 6px' } }, hintText))
    } else {
      controls.push(h('div', { key: 'list-label', className: 'mpe-muted', style: { padding: '8px 8px 2px' } }, props.t('personasLabel')))

      if (library.status === 'loading' && library.personas.length === 0) {
        controls.push(h('div', { key: 'list-loading', className: 'mpe-muted', style: { padding: '4px 8px' } }, props.t('loading')))
      } else if (library.status === 'error' && library.personas.length === 0) {
        controls.push(h('div', {
          key: 'list-error',
          style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px', padding: '2px 8px 4px' },
        },
          h('span', { className: 'mpe-warn' }, props.t('requestFailed')),
          h('button', {
            type: 'button',
            className: 'mpe-btn mpe-btn-sm',
            onClick: () => { store.refreshLibrary().catch(() => {}) },
          }, props.t('reload')),
        ))
      } else {
        for (const item of library.personas) {
          const selected = item.id === resolution.effectivePersonaId
          controls.push(h('button', {
            key: item.id,
            type: 'button',
            role: 'menuitemradio',
            'aria-checked': selected,
            disabled,
            title: item.description || item.name,
            className: 'mpe-row mpe-row-radio',
            onClick: () => run(personaCommand.select(item.id)),
          },
            h('span', { 'aria-hidden': true, className: selected ? 'mpe-radio is-selected' : 'mpe-radio' },
              selected ? h('span', { className: 'mpe-radio-dot' }) : null,
            ),
            h('span', { style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 } },
              h('span', { style: { color: 'var(--dsw-alias-label-primary)', fontSize: '13px', lineHeight: '20px' } }, item.name),
              item.description
                ? h('span', { className: 'mpe-muted', style: { wordBreak: 'break-word' } }, item.description)
                : null,
            ),
          ))
        }
      }

      if (view.enabled && libraryReady && resolution.missingPersonaId !== null) {
        controls.push(h('div', { key: 'missing', className: 'mpe-warn', style: { padding: '4px 8px' } },
          props.t('missingFile'), resolution.missingPersonaId))
      }
    }

    return h('div', { className: 'meteo-persona mpe-pane' }, controls)
  }

  return { PersonaMenuItem, PersonaPane }
}
