window.__ModuleLoader__.load({
  id: 'dsh-meteo-plugin-kit',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const PANE_KEY = 'coreutils-persona'
    const LOCALE_NS = 'coreutils-persona'

    const ZH = {
      title: '人格提示词',
      toggleLabel: '本轮对话替换人格提示词',
      on: '开启',
      off: '关闭',
      unsupported: '当前预设不支持',
      unsupportedHint: '人格提示词替换仅支持 standard、ptc 与 cordis 预设。',
      personasLabel: '人格文件',
      missingFile: '所选人格文件已不存在，已回退默认人格：',
      loading: '读取中…',
    }

    const EN = {
      title: 'Persona prompt',
      toggleLabel: 'Replace persona prompt in this session',
      on: 'On',
      off: 'Off',
      unsupported: 'Unsupported preset',
      unsupportedHint: 'Persona prompt replacement supports standard, ptc, and cordis presets only.',
      personasLabel: 'Persona file',
      missingFile: 'Selected persona file is missing; falling back to default: ',
      loading: 'Loading…',
    }

    const menuRowStyle = {
      alignItems: 'center',
      background: 'transparent',
      border: 'none',
      borderRadius: 'var(--dsw-radius-sm, 4px)',
      boxSizing: 'border-box',
      color: 'var(--dsw-alias-label-primary)',
      cursor: 'pointer',
      display: 'flex',
      font: 'inherit',
      fontSize: '13px',
      fontWeight: 400,
      gap: '8px',
      justifyContent: 'space-between',
      lineHeight: '20px',
      minHeight: '32px',
      padding: '6px 12px',
      textAlign: 'left',
      width: '100%',
    }

    function mutedText(color = 'var(--dsw-alias-label-secondary)') {
      return {
        color,
        fontSize: '12px',
        lineHeight: '16px',
      }
    }

    function renderSwitchTrack(enabled) {
      return h('span', {
        'aria-hidden': true,
        style: {
          alignItems: 'center',
          background: enabled
            ? 'var(--dsw-alias-brand-primary)'
            : 'color-mix(in srgb, var(--dsw-alias-label-primary) 24%, var(--dsw-alias-bg-base))',
          border: enabled
            ? '1px solid var(--dsw-alias-brand-primary)'
            : '1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 36%, transparent)',
          borderRadius: '999px',
          boxSizing: 'border-box',
          display: 'flex',
          flexShrink: 0,
          height: '20px',
          padding: '2px',
          width: '36px',
        },
      },
        h('span', {
          style: {
            background: 'var(--dsw-alias-bg-base)',
            borderRadius: '50%',
            boxShadow: '0 1px 2px rgba(0, 0, 0, 0.18)',
            display: 'block',
            height: '14px',
            transform: enabled ? 'translateX(16px)' : 'translateX(0px)',
            transition: 'transform 120ms ease',
            width: '14px',
          },
        }),
      )
    }

    function renderRadioIndicator(selected) {
      return h('span', {
        'aria-hidden': true,
        style: {
          alignItems: 'center',
          border: selected
            ? '1.5px solid var(--dsw-alias-brand-primary)'
            : '1.5px solid var(--dsw-alias-label-secondary)',
          borderRadius: '50%',
          boxSizing: 'border-box',
          display: 'flex',
          flexShrink: 0,
          height: '14px',
          justifyContent: 'center',
          marginTop: '3px',
          width: '14px',
        },
      },
        selected
          ? h('span', { style: { background: 'var(--dsw-alias-brand-primary)', borderRadius: '50%', height: '6px', width: '6px' } })
          : null,
      )
    }

    async function runPersonaCommand(ctx, sessionId, line, signal) {
      const agentCtx = ctx.sessions.scope(sessionId)
      if (!agentCtx) {
        throw new Error('Session is not retained in the current window')
      }
      const response = await agentCtx.remote.commands.execute(line, [], signal)
      if (!response.ok) throw response.error
      const execution = response.value
      if (!execution || !execution.result || execution.result.kind !== 'success') {
        throw new Error(execution?.result?.text || 'Persona command failed')
      }
    }

    function PersonaMenuItem(props) {
      const view = props.useProjection('coreutilsPersona')
      const title = props.t('title')
      let rightText = props.t('off')
      if (!view) rightText = props.t('loading')
      else if (!view.supported) rightText = props.t('unsupported')
      else if (view.enabled) rightText = props.t('on')

      return h('button', {
        type: 'button',
        role: 'menuitem',
        'data-model-menu-pane': PANE_KEY,
        disabled: props.locked,
        style: {
          ...menuRowStyle,
          cursor: props.locked ? 'default' : 'pointer',
          opacity: props.locked ? 0.55 : 1,
          padding: '6px 10px 6px 8px',
        },
        onClick: () => {
          if (props.locked) return
          props.openPane({ key: PANE_KEY, title })
        },
        },
        h('span', { style: { whiteSpace: 'nowrap' } }, title),
        h('span', { style: { alignItems: 'center', display: 'flex', flexShrink: 0, gap: '4px' } },
          h('span', {
            style: {
              color: 'var(--dsw-alias-label-secondary)',
              fontSize: '13px',
              lineHeight: '20px',
              whiteSpace: 'nowrap',
            },
          }, rightText),
          h('svg', {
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
          ),
        ),
      )
    }

    function PersonaPane(props) {
      const view = props.useProjection('coreutilsPersona')
      const [busy, setBusy] = React.useState(false)
      const switchRef = React.useRef(null)

      React.useEffect(() => {
        switchRef.current?.focus()
      }, [])

      const run = (line) => {
        if (busy || props.locked) return
        setBusy(true)
        props.runCommand(line)
          .catch((error) => {
            const message = error && error.message ? error.message : String(error)
            props.reportFailure(message)
          })
          .finally(() => {
            setBusy(false)
          })
      }

      if (!view) {
        return h('div', { style: { padding: '6px 8px', width: '100%', boxSizing: 'border-box' } }, h('span', { style: mutedText() }, props.t('loading')))
      }

      const disabled = props.locked || busy || !view.supported
      const currentItem = view.personas.find((item) => item.id === view.personaId)
      const missingSelected = view.enabled && !currentItem

      const controls = [
        h('button', {
          key: 'switch',
          ref: switchRef,
          type: 'button',
          role: 'switch',
          'aria-checked': view.enabled,
          disabled,
          style: { ...menuRowStyle, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.6 : 1, padding: '6px 8px' },
          onClick: () => run(view.enabled ? '/coreutils-persona off' : `/coreutils-persona on ${view.personaId}`),
        },
          h('span', { style: { lineHeight: '18px' } }, props.t('toggleLabel')),
          renderSwitchTrack(view.enabled),
        ),
      ]

      if (!view.supported) {
        controls.push(h('div', { key: 'unsupported', style: { ...mutedText(), padding: '2px 8px 6px' } }, props.t('unsupportedHint')))
      } else {
        controls.push(h('div', {
          key: 'list-label',
          style: { ...mutedText(), padding: '8px 8px 2px' },
        }, props.t('personasLabel')))

        for (const item of view.personas) {
          const selected = item.id === view.personaId
          controls.push(h('button', {
            key: item.id,
            type: 'button',
            role: 'menuitemradio',
            'aria-checked': selected,
            disabled,
            title: item.description || item.name,
            style: {
              ...menuRowStyle,
              alignItems: 'flex-start',
              cursor: disabled ? 'default' : 'pointer',
              gap: '8px',
              justifyContent: 'flex-start',
              minHeight: 0,
              opacity: disabled ? 0.6 : 1,
              padding: '6px 8px',
            },
            onClick: () => run(`/coreutils-persona select ${item.id}`),
          },
            renderRadioIndicator(selected),
            h('span', { style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 } },
              h('span', { style: { color: 'var(--dsw-alias-label-primary)', fontSize: '13px', lineHeight: '20px' } }, item.name),
              item.description
                ? h('span', { style: { ...mutedText(), wordBreak: 'break-word' } }, item.description)
                : null,
            ),
          ))
        }

        if (missingSelected) {
          controls.push(h('div', {
            key: 'missing',
            style: { ...mutedText('var(--dsw-alias-state-warn-primary)'), padding: '4px 8px' },
          }, props.t('missingFile'), view.personaId))
        }
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px', padding: '2px 0', width: '100%', boxSizing: 'border-box' } }, controls)
    }

    return {
      inject: ['slots', 'locale', 'sessions'],
      apply(ctx) {
        ctx.effect(() => {
          const disposeZh = ctx.locale.register(LOCALE_NS, 'zh', ZH)
          const disposeEn = ctx.locale.register(LOCALE_NS, 'en', EN)
          return () => {
            disposeZh()
            disposeEn()
          }
        })

        ctx.slots.inject('conversation.input.model.options', () => ctx.slots.register({
          name: 'conversation.input.model.options',
          id: 'coreutils-persona',
          order: 50,
          locale: LOCALE_NS,
        }, PersonaMenuItem))

        ctx.slots.inject('conversation.input.model.pane', () => ctx.slots.register({
          name: 'conversation.input.model.pane',
          key: PANE_KEY,
          locale: LOCALE_NS,
          inject: (sessionId) => ({
            runCommand: (line) => runPersonaCommand(ctx, sessionId, line),
          }),
        }, PersonaPane))
      },
    }
  },
})
