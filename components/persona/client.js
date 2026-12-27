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
      missingFile: '所选人格文件已不存在，正在使用默认人格：',
      loading: '读取中…',
      editorEntry: '编辑人格文档',
      close: '关闭',
      newDocument: '新建',
      editTitle: '编辑人格文档',
      newTitle: '新建人格文档',
      docName: '文档名',
      docNameHint: '创建后不可修改，用作文件名与会话选择',
      titleLabel: '展示标题',
      descriptionLabel: '展示介绍',
      bodyLabel: '正文',
      originLabel: '来源',
      originBundled: '内置',
      originImported: '导入',
      originUser: '用户文档',
      save: '保存',
      saving: '保存中…',
      saved: '已保存',
      delete: '删除',
      deleteConfirm: '确认删除',
      deleting: '删除中…',
      cancel: '取消',
      reload: '重新读取',
      loadingDocument: '正在读取人格文档…',
      readOnlyDelete: '内置或导入文档不可删除，保存后会创建可删除的用户副本。',
      overrideHint: '保存后会写入用户人格库，并覆盖当前只读版本。',
      deleteUserConfirm: '删除这份用户人格文档？如存在内置或导入版本，删除后会恢复该版本；此操作不能撤销。',
      conflict: '文件已被外部修改，请重新读取后再操作。',
      invalidDraft: '请检查文档名、展示标题、展示介绍与正文。',
      idExists: '这个文档名已经存在，请换一个。',
      notFound: '人格文档不存在，可能已被删除。',
      requestFailed: '请求失败，请稍后重试。',
      discardTitle: '放弃未保存的修改？',
      discardBody: '当前修改尚未保存，放弃后无法恢复。',
      keepEditing: '继续编辑',
      discardChanges: '放弃修改',
      unsavedDeleteHint: '删除会同时丢弃当前未保存的修改。',
    }

    const EN = {
      title: 'Persona prompt',
      toggleLabel: 'Replace persona prompt in this session',
      on: 'On',
      off: 'Off',
      unsupported: 'Unsupported preset',
      unsupportedHint: 'Persona prompt replacement supports standard, ptc, and cordis presets only.',
      personasLabel: 'Persona file',
      missingFile: 'Selected persona file is missing; using the default persona instead: ',
      loading: 'Loading…',
      editorEntry: 'Edit persona document',
      close: 'Close',
      newDocument: 'New',
      editTitle: 'Edit persona document',
      newTitle: 'New persona document',
      docName: 'Document name',
      docNameHint: 'Fixed after creation; used as the filename and session identifier',
      titleLabel: 'Display title',
      descriptionLabel: 'Description',
      bodyLabel: 'Body',
      originLabel: 'Source',
      originBundled: 'Built-in',
      originImported: 'Imported',
      originUser: 'User document',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Saved',
      delete: 'Delete',
      deleteConfirm: 'Confirm delete',
      deleting: 'Deleting…',
      cancel: 'Cancel',
      reload: 'Reload',
      loadingDocument: 'Loading persona document…',
      readOnlyDelete: 'Built-in and imported documents cannot be deleted. Saving creates a removable user copy.',
      overrideHint: 'Saving writes to the user persona library and overrides the current read-only version.',
      deleteUserConfirm: 'Delete this user persona document? A built-in or imported version with the same name will return if one exists. This cannot be undone.',
      conflict: 'The file changed outside the editor. Reload before trying again.',
      invalidDraft: 'Check the document name, display title, description, and body.',
      idExists: 'A persona with this document name already exists. Choose another.',
      notFound: 'The persona document does not exist and may have been deleted.',
      requestFailed: 'The request failed. Try again shortly.',
      discardTitle: 'Discard unsaved changes?',
      discardBody: 'The current edits have not been saved and cannot be recovered after discarding.',
      keepEditing: 'Keep editing',
      discardChanges: 'Discard changes',
      unsavedDeleteHint: 'Deleting will also discard the current unsaved edits.',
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

    const inputStyle = {
      background: 'var(--dsw-alias-bg-base)',
      border: '1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 28%, transparent)',
      borderRadius: 'var(--dsw-radius-sm, 6px)',
      boxSizing: 'border-box',
      color: 'var(--dsw-alias-label-primary)',
      font: 'inherit',
      fontSize: '14px',
      lineHeight: '20px',
      padding: '8px 10px',
      width: '100%',
    }

    const smallButtonStyle = {
      alignItems: 'center',
      background: 'transparent',
      border: '1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 28%, transparent)',
      borderRadius: 'var(--dsw-radius-sm, 4px)',
      color: 'var(--dsw-alias-label-primary)',
      cursor: 'pointer',
      display: 'inline-flex',
      font: 'inherit',
      fontSize: '12px',
      lineHeight: '18px',
      minHeight: '28px',
      padding: '4px 9px',
    }

    const fieldStyle = {
      display: 'flex',
      flexDirection: 'column',
      gap: '3px',
    }

    const modalButtonStyle = {
      ...smallButtonStyle,
      fontSize: '13px',
      justifyContent: 'center',
      minHeight: '32px',
      padding: '5px 12px',
    }

    const primaryButtonStyle = {
      ...modalButtonStyle,
      background: 'var(--dsw-alias-brand-primary)',
      borderColor: 'var(--dsw-alias-brand-primary)',
      color: 'var(--dsw-alias-bg-base)',
      fontWeight: 500,
    }

    const EMPTY_PERSONA_DRAFT = Object.freeze({ id: '', name: '', description: '', body: '' })

    function samePersonaDraft(left, right) {
      return left.id === right.id
        && left.name === right.name
        && left.description === right.description
        && left.body === right.body
    }

    let personaEditorRequest = null
    let personaEditorSequence = 0
    const personaEditorListeners = new Set()

    function setPersonaEditorRequest(next) {
      personaEditorRequest = next
      for (const listener of personaEditorListeners) listener()
    }

    function openPersonaEditor(initialId, existingIds) {
      if (personaEditorRequest !== null) return
      setPersonaEditorRequest({
        key: ++personaEditorSequence,
        initialId,
        existingIds,
      })
    }

    function closePersonaEditor() {
      setPersonaEditorRequest(null)
    }

    function usePersonaEditorRequest() {
      const [request, setRequest] = React.useState(personaEditorRequest)
      React.useEffect(() => {
        const sync = () => setRequest(personaEditorRequest)
        personaEditorListeners.add(sync)
        sync()
        return () => {
          personaEditorListeners.delete(sync)
        }
      }, [])
      return request
    }

    function errorMessage(error, t) {
      if (error?.code === 'conflict') return t('conflict')
      if (error?.code === 'invalid') return t('invalidDraft')
      if (error?.code === 'not-found') return t('notFound')
      return t('requestFailed')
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

    async function requestPersonaDocument(body, signal) {
      const base = typeof document !== 'undefined' && typeof document.baseURI === 'string'
        ? document.baseURI
        : undefined
      const url = base ? new URL('meteo-persona/api/document', base) : '/meteo-persona/api/document'
      const response = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      })

      let payload
      try {
        payload = JSON.parse(await response.text())
      } catch {
        const error = new Error('Invalid persona API response')
        error.code = 'request'
        throw error
      }
      if (!response.ok || !payload || payload.ok !== true) {
        const error = new Error(payload?.error?.message || `Persona request failed (${response.status})`)
        error.code = payload?.error?.code || 'request'
        throw error
      }
      return payload.result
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

    function PersonaEditor(props) {
      const { t, request, initialId, existingIds, onClose } = props
      const [mode, setMode] = React.useState(initialId ? 'loading' : 'new')
      const [draft, setDraft] = React.useState(EMPTY_PERSONA_DRAFT)
      const [baseline, setBaseline] = React.useState(EMPTY_PERSONA_DRAFT)
      const [knownIds, setKnownIds] = React.useState(existingIds)
      const [origin, setOrigin] = React.useState(null)
      const [revision, setRevision] = React.useState(null)
      const [busyAction, setBusyAction] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [conflict, setConflict] = React.useState(false)
      const [notice, setNotice] = React.useState('')
      const [confirmDelete, setConfirmDelete] = React.useState(false)
      const [confirmDiscard, setConfirmDiscard] = React.useState(null)
      const abortRef = React.useRef(null)
      const mountedRef = React.useRef(false)
      const dialogRef = React.useRef(null)
      const confirmRef = React.useRef(null)
      const primaryFieldRef = React.useRef(null)
      const previousFocusRef = React.useRef(null)
      const busy = busyAction !== null
      const dirty = !samePersonaDraft(draft, baseline)

      function cancelPending() {
        if (abortRef.current) {
          abortRef.current.abort()
          abortRef.current = null
        }
      }

      function beginRequest() {
        cancelPending()
        const controller = new AbortController()
        abortRef.current = controller
        return controller
      }

      function isCurrent(controller) {
        return mountedRef.current && abortRef.current === controller
      }

      function applyDocument(doc) {
        const next = { id: doc.id, name: doc.name, description: doc.description, body: doc.body }
        setDraft(next)
        setBaseline(next)
        setOrigin(doc.origin)
        setRevision(doc.revision)
        setMode('edit')
        setConfirmDelete(false)
        setConfirmDiscard(null)
      }

      function startNew() {
        cancelPending()
        setDraft(EMPTY_PERSONA_DRAFT)
        setBaseline(EMPTY_PERSONA_DRAFT)
        setOrigin(null)
        setRevision(null)
        setMode('new')
        setError(null)
        setConflict(false)
        setNotice('')
        setConfirmDelete(false)
        setConfirmDiscard(null)
        setBusyAction(null)
      }

      async function loadExisting(id) {
        const controller = beginRequest()
        setMode('loading')
        setBaseline(draft)
        setBusyAction(null)
        setError(null)
        setConflict(false)
        setNotice('')
        setConfirmDelete(false)
        setConfirmDiscard(null)
        try {
          const doc = await request({ action: 'read', id }, controller.signal)
          if (!isCurrent(controller)) return
          applyDocument(doc)
        } catch (loadError) {
          if (!isCurrent(controller) || controller.signal.aborted) return
          setMode('failed')
          setError(errorMessage(loadError, t))
        }
      }

      React.useEffect(() => {
        mountedRef.current = true
        previousFocusRef.current = typeof document !== 'undefined' ? document.activeElement : null
        if (initialId) loadExisting(initialId)
        else startNew()
        return () => {
          mountedRef.current = false
          cancelPending()
          const previous = previousFocusRef.current
          if (previous && typeof previous.focus === 'function' && previous.isConnected) previous.focus()
        }
      }, [initialId])

      React.useEffect(() => {
        if (confirmDiscard && confirmRef.current) confirmRef.current.focus()
        else if ((mode === 'edit' || mode === 'new') && primaryFieldRef.current) primaryFieldRef.current.focus()
      }, [confirmDiscard])

      React.useEffect(() => {
        if (!confirmDiscard && (mode === 'edit' || mode === 'new') && primaryFieldRef.current) {
          primaryFieldRef.current.focus()
        }
      }, [mode])

      React.useEffect(() => {
        if (typeof document === 'undefined') return
        function handleKeyDown(event) {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            if (confirmDiscard) {
              setConfirmDiscard(null)
              return
            }
            if (confirmDelete) {
              setConfirmDelete(false)
              return
            }
            requestClose()
            return
          }
          if (event.key !== 'Tab') return
          const root = confirmDiscard ? confirmRef.current : dialogRef.current
          if (!root) return
          const focusable = [...root.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          )].filter((element) => element.offsetParent !== null)
          if (focusable.length === 0) {
            event.preventDefault()
            root.focus()
            return
          }
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          if (event.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', handleKeyDown, true)
        return () => document.removeEventListener('keydown', handleKeyDown, true)
      }, [busy, dirty, confirmDiscard, confirmDelete])

      function updateField(field, value) {
        setDraft((current) => ({ ...current, [field]: value }))
        setNotice('')
      }

      function requestClose() {
        if (busy) return
        if (dirty) {
          setConfirmDiscard('close')
          setConfirmDelete(false)
          return
        }
        onClose()
      }

      function performDiscardAction() {
        const action = confirmDiscard
        setConfirmDiscard(null)
        if (action === 'close') onClose()
        else if (action === 'new') startNew()
        else if (action === 'reload') loadExisting(draft.id)
      }

      function requestNew() {
        if (busy) return
        if (dirty) {
          setConfirmDiscard('new')
          setConfirmDelete(false)
          return
        }
        startNew()
      }

      function requestReload() {
        if (busy) return
        if (dirty) {
          setConfirmDiscard('reload')
          setConfirmDelete(false)
          return
        }
        loadExisting(draft.id)
      }

      async function save() {
        if (busy || mode === 'loading' || mode === 'failed') return
        const normalizedId = draft.id.trim()
        if (mode === 'new' && knownIds.includes(normalizedId)) {
          setError(t('idExists'))
          setConflict(false)
          setNotice('')
          return
        }

        const controller = beginRequest()
        const savingNew = mode === 'new'
        setBusyAction('save')
        setError(null)
        setConflict(false)
        setNotice('')
        setConfirmDelete(false)
        try {
          const saved = await request({
            action: 'save',
            draft: { ...draft, id: normalizedId },
            expectedRevision: savingNew ? null : revision,
          }, controller.signal)
          if (!isCurrent(controller)) return
          applyDocument(saved)
          setKnownIds((current) => current.includes(saved.id) ? current : [...current, saved.id])
          setBusyAction(null)
          setNotice(t('saved'))
        } catch (saveError) {
          if (!isCurrent(controller) || controller.signal.aborted) return
          setBusyAction(null)
          setError(errorMessage(saveError, t))
          setConflict(saveError?.code === 'conflict')
        }
      }

      async function remove() {
        if (busy || mode !== 'edit' || origin !== 'user' || typeof revision !== 'string') return
        if (!confirmDelete) {
          setConfirmDelete(true)
          return
        }

        const controller = beginRequest()
        setBusyAction('delete')
        setError(null)
        setConflict(false)
        setNotice('')
        try {
          await request({ action: 'delete', id: draft.id, expectedRevision: revision }, controller.signal)
          if (!isCurrent(controller)) return
          onClose()
        } catch (deleteError) {
          if (!isCurrent(controller) || controller.signal.aborted) return
          setBusyAction(null)
          setConfirmDelete(false)
          setError(errorMessage(deleteError, t))
          setConflict(deleteError?.code === 'conflict')
        }
      }

      function renderField(key, label, control, hint) {
        return h('label', { key, style: fieldStyle },
          h('span', { style: mutedText() }, label),
          control,
          hint ? h('span', { style: mutedText() }, hint) : null,
        )
      }

      const originText = origin === 'bundled'
        ? t('originBundled')
        : origin === 'imported'
          ? t('originImported')
          : origin === 'user'
            ? t('originUser')
            : null
      const titleId = 'coreutils-persona-editor-title'
      const discardTitleId = 'coreutils-persona-discard-title'
      const header = h('div', {
        style: {
          alignItems: 'center',
          background: 'var(--dsw-alias-bg-base)',
          borderBottom: '1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 14%, transparent)',
          display: 'flex',
          flexShrink: 0,
          gap: '12px',
          justifyContent: 'space-between',
          padding: '14px 20px',
        },
      },
        h('div', { style: { alignItems: 'baseline', display: 'flex', flexWrap: 'wrap', gap: '8px 12px', minWidth: 0 } },
          h('span', {
            id: titleId,
            role: 'heading',
            'aria-level': 2,
            style: { fontSize: '17px', fontWeight: 600, lineHeight: '24px' },
          }, mode === 'new' ? t('newTitle') : t('editTitle')),
          originText !== null
            ? h('span', { style: { ...mutedText(), whiteSpace: 'nowrap' } }, `${t('originLabel')} · ${originText}`)
            : null,
        ),
        h('div', { style: { display: 'flex', flexShrink: 0, gap: '8px' } },
          h('button', {
            type: 'button',
            disabled: busy,
            style: { ...modalButtonStyle, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.55 : 1 },
            onClick: requestNew,
          }, t('newDocument')),
          h('button', {
            type: 'button',
            disabled: busy,
            style: { ...modalButtonStyle, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.55 : 1 },
            onClick: requestClose,
          }, t('close')),
        ),
      )

      function renderFrame(content, footer) {
        return h('div', {
          style: {
            alignItems: 'center',
            background: 'color-mix(in srgb, var(--dsw-alias-label-primary) 30%, transparent)',
            boxSizing: 'border-box',
            display: 'flex',
            inset: 0,
            justifyContent: 'center',
            padding: '16px',
            pointerEvents: 'auto',
            position: 'fixed',
          },
          onMouseDown: (event) => {
            if (event.target === event.currentTarget) event.preventDefault()
          },
        },
          h('div', {
            ref: dialogRef,
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': titleId,
            tabIndex: -1,
            style: {
              background: 'var(--dsw-alias-bg-base)',
              border: '1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 16%, transparent)',
              borderRadius: 'var(--dsw-radius-lg, 12px)',
              boxShadow: '0 18px 48px rgba(0, 0, 0, 0.24)',
              boxSizing: 'border-box',
              color: 'var(--dsw-alias-label-primary)',
              display: 'flex',
              flexDirection: 'column',
              height: 'min(760px, calc(100vh - 32px))',
              maxWidth: '100%',
              outline: 'none',
              overflow: 'hidden',
              position: 'relative',
              width: 'min(720px, calc(100vw - 32px))',
            },
          },
            header,
            content,
            footer,
            confirmDiscard !== null
              ? h('div', {
                style: {
                  alignItems: 'center',
                  background: 'color-mix(in srgb, var(--dsw-alias-bg-base) 88%, transparent)',
                  boxSizing: 'border-box',
                  display: 'flex',
                  inset: 0,
                  justifyContent: 'center',
                  padding: '20px',
                  position: 'absolute',
                },
              },
                h('div', {
                  ref: confirmRef,
                  tabIndex: -1,
                  role: 'alertdialog',
                  'aria-modal': 'true',
                  'aria-labelledby': discardTitleId,
                  style: {
                    background: 'var(--dsw-alias-bg-base)',
                    border: '1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 20%, transparent)',
                    borderRadius: 'var(--dsw-radius-lg, 12px)',
                    boxShadow: '0 10px 32px rgba(0, 0, 0, 0.2)',
                    maxWidth: '400px',
                    padding: '18px',
                    width: '100%',
                  },
                },
                  h('div', { id: discardTitleId, style: { fontSize: '15px', fontWeight: 600, lineHeight: '22px' } }, t('discardTitle')),
                  h('p', { style: { ...mutedText(), margin: '8px 0 16px' } }, t('discardBody')),
                  h('div', { style: { display: 'flex', gap: '8px', justifyContent: 'flex-end' } },
                    h('button', {
                      type: 'button',
                      style: modalButtonStyle,
                      onClick: () => setConfirmDiscard(null),
                    }, t('keepEditing')),
                    h('button', {
                      type: 'button',
                      style: {
                        ...primaryButtonStyle,
                        background: 'var(--dsw-alias-state-warn-primary)',
                        borderColor: 'var(--dsw-alias-state-warn-primary)',
                      },
                      onClick: performDiscardAction,
                    }, t('discardChanges')),
                  ),
                ),
              )
              : null,
          ),
        )
      }

      if (mode === 'loading') {
        return renderFrame(
          h('div', { style: { ...mutedText(), flex: 1, padding: '24px 20px' } }, t('loadingDocument')),
          null,
        )
      }

      if (mode === 'failed') {
        return renderFrame(
          h('div', {
            role: 'alert',
            style: { display: 'flex', flex: 1, flexDirection: 'column', alignItems: 'flex-start', gap: '12px', padding: '24px 20px' },
          },
            h('span', { style: mutedText('var(--dsw-alias-state-warn-primary)') }, error || t('requestFailed')),
            initialId ? h('button', {
              type: 'button',
              style: modalButtonStyle,
              onClick: () => loadExisting(initialId),
            }, t('reload')) : null,
          ),
          null,
        )
      }

      const canDelete = mode === 'edit' && origin === 'user' && typeof revision === 'string'
      const disabledStyle = busy ? { opacity: 0.55 } : null

      const formBody = h('div', {
        style: {
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          gap: '16px',
          minHeight: 0,
          overflowY: 'auto',
          padding: '20px',
          width: '100%',
          boxSizing: 'border-box',
        },
      },
        mode === 'edit' && origin !== 'user'
          ? h('div', { style: mutedText() }, t('overrideHint'))
          : null,
        renderField('persona-id', t('docName'), h('input', {
          ref: mode === 'new' ? primaryFieldRef : undefined,
          type: 'text',
          name: 'persona-id',
          value: draft.id,
          readOnly: mode === 'edit',
          disabled: busy,
          spellCheck: false,
          autoComplete: 'off',
          placeholder: 'my-persona',
          style: { ...inputStyle, ...(mode === 'edit' ? { opacity: 0.72 } : null), ...disabledStyle },
          onChange: (event) => updateField('id', event.target.value),
        }), mode === 'new' ? t('docNameHint') : null),
        renderField('persona-title', t('titleLabel'), h('input', {
          ref: mode === 'new' ? undefined : primaryFieldRef,
          type: 'text',
          name: 'persona-title',
          value: draft.name,
          disabled: busy,
          style: { ...inputStyle, ...disabledStyle },
          onChange: (event) => updateField('name', event.target.value),
        })),
        renderField('persona-description', t('descriptionLabel'), h('input', {
          type: 'text',
          name: 'persona-description',
          value: draft.description,
          disabled: busy,
          style: { ...inputStyle, ...disabledStyle },
          onChange: (event) => updateField('description', event.target.value),
        })),
        renderField('persona-body', t('bodyLabel'), h('textarea', {
          name: 'persona-body',
          value: draft.body,
          disabled: busy,
          spellCheck: false,
          style: {
            ...inputStyle,
            fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
            lineHeight: '21px',
            minHeight: '240px',
            height: '36vh',
            resize: 'vertical',
            ...disabledStyle,
          },
          onChange: (event) => updateField('body', event.target.value),
        })),
        mode === 'edit' && origin !== 'user'
          ? h('div', { style: mutedText() }, t('readOnlyDelete'))
          : null,
      )

      const footer = h('div', {
        style: {
          background: 'var(--dsw-alias-bg-base)',
          borderTop: '1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 14%, transparent)',
          display: 'flex',
          flexDirection: 'column',
          flexShrink: 0,
          gap: '10px',
          padding: '12px 20px 16px',
        },
      },
        error
          ? h('div', {
            role: 'alert',
            style: {
              ...mutedText('var(--dsw-alias-state-warn-primary)'),
              alignItems: 'center',
              display: 'flex',
              gap: '10px',
              justifyContent: 'space-between',
            },
          },
            h('span', null, error),
            conflict && mode === 'edit'
              ? h('button', {
                type: 'button',
                disabled: busy,
                style: { ...modalButtonStyle, flexShrink: 0 },
                onClick: requestReload,
              }, t('reload'))
              : null,
          )
          : null,
        notice
          ? h('div', { role: 'status', style: mutedText() }, notice)
          : null,
        h('div', { style: { alignItems: 'center', display: 'flex', gap: '8px' } },
          h('button', {
            type: 'button',
            disabled: busy,
            style: {
              ...primaryButtonStyle,
              cursor: busy ? 'default' : 'pointer',
              minWidth: '72px',
              opacity: busy ? 0.55 : 1,
            },
            onClick: save,
          }, busyAction === 'save' ? t('saving') : t('save')),
          h('button', {
            type: 'button',
            disabled: busy || !canDelete,
            style: {
              ...modalButtonStyle,
              borderColor: 'color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, transparent)',
              color: 'var(--dsw-alias-state-warn-primary)',
              cursor: busy || !canDelete ? 'default' : 'pointer',
              opacity: !canDelete ? 0.45 : busy ? 0.55 : 1,
            },
            onClick: remove,
          }, busyAction === 'delete' ? t('deleting') : confirmDelete ? t('deleteConfirm') : t('delete')),
        ),
        confirmDelete
          ? h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '8px' } },
            h('span', { style: mutedText('var(--dsw-alias-state-warn-primary)') },
              dirty ? `${t('deleteUserConfirm')} ${t('unsavedDeleteHint')}` : t('deleteUserConfirm')),
            h('button', {
              type: 'button',
              disabled: busy,
              style: modalButtonStyle,
              onClick: () => setConfirmDelete(false),
            }, t('cancel')),
          )
          : null,
      )

      return renderFrame(formBody, footer)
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
      const missingSelected = view.enabled && view.missingPersonaId !== null

      const controls = [
        h('button', {
          key: 'editor',
          type: 'button',
          role: 'menuitem',
          disabled: props.locked,
          style: {
            ...menuRowStyle,
            cursor: props.locked ? 'default' : 'pointer',
            opacity: props.locked ? 0.55 : 1,
            padding: '6px 8px',
          },
          onClick: () => {
            if (props.locked) return
            openPersonaEditor(view.effectivePersonaId, view.personas.map((item) => item.id))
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
        h('button', {
          key: 'switch',
          ref: switchRef,
          type: 'button',
          role: 'switch',
          'aria-checked': view.enabled,
          disabled,
          style: { ...menuRowStyle, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.6 : 1, padding: '6px 8px' },
          onClick: () => run(view.enabled ? '/coreutils-persona off' : '/coreutils-persona on'),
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
          const selected = item.id === view.effectivePersonaId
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
          }, props.t('missingFile'), view.missingPersonaId))
        }
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px', padding: '2px 0', width: '100%', boxSizing: 'border-box' } }, controls)
    }

    function PersonaEditorOverlay(props) {
      const editor = usePersonaEditorRequest()
      if (editor === null) return null
      return h(PersonaEditor, {
        key: editor.key,
        t: props.t,
        request: props.requestPersona,
        initialId: editor.initialId,
        existingIds: editor.existingIds,
        onClose: closePersonaEditor,
      })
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

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'coreutils-persona-editor',
          order: 150,
          locale: LOCALE_NS,
          inject: () => ({
            requestPersona: (body, signal) => requestPersonaDocument(body, signal),
          }),
        }, PersonaEditorOverlay))
      },
    }
  },
})
