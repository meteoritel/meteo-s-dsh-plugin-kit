import { useStyleSheet } from '../../../shared/client/styles.js'
import { EMPTY_PERSONA_DRAFT, samePersonaDraft } from './store.js'
import { styles } from './styles.js'

const NEW_PERSONA_OPTION = '__new__'

function errorMessage(error, t) {
  if (error?.code === 'conflict') return t('conflict')
  if (error?.code === 'invalid') return t('invalidDraft')
  if (error?.code === 'not-found') return t('notFound')
  return t('requestFailed')
}

function originLabelFor(t, origin) {
  if (origin === 'bundled') return t('originBundled')
  if (origin === 'imported') return t('originImported')
  if (origin === 'user') return t('originUser')
  return null
}

export function createPersonaEditor(React) {
  const h = React.createElement

  function PersonaEditor({ t, store, initialId, personas, onClose }) {
    useStyleSheet(React, 'meteo-persona', styles)
    const [mode, setMode] = React.useState(initialId ? 'loading' : 'new')
    const [currentId, setCurrentId] = React.useState(initialId ?? null)
    const [draft, setDraft] = React.useState(EMPTY_PERSONA_DRAFT)
    const [baseline, setBaseline] = React.useState(EMPTY_PERSONA_DRAFT)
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
      setCurrentId(doc.id)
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
      setCurrentId(null)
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
      setCurrentId(id)
      setMode('loading')
      setBaseline(draft)
      setBusyAction(null)
      setError(null)
      setConflict(false)
      setNotice('')
      setConfirmDelete(false)
      setConfirmDiscard(null)
      try {
        const doc = await store.request({ action: 'read', id }, controller.signal)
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
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        )].filter(element => element.offsetParent !== null)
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
      setDraft(current => ({ ...current, [field]: value }))
      setNotice('')
    }

    function requestClose() {
      if (busy) return
      if (dirty) {
        setConfirmDiscard({ type: 'close' })
        setConfirmDelete(false)
        return
      }
      onClose()
    }

    function performDiscardAction() {
      const pending = confirmDiscard
      setConfirmDiscard(null)
      if (pending === null) return
      if (pending.type === 'close') onClose()
      else if (pending.type === 'new') startNew()
      else if (pending.type === 'reload') loadExisting(currentId)
      else if (pending.type === 'switch') loadExisting(pending.id)
    }

    function requestNew() {
      if (busy) return
      if (dirty) {
        setConfirmDiscard({ type: 'new' })
        setConfirmDelete(false)
        return
      }
      startNew()
    }

    function requestReload() {
      if (busy || currentId === null) return
      if (dirty) {
        setConfirmDiscard({ type: 'reload' })
        setConfirmDelete(false)
        return
      }
      loadExisting(currentId)
    }

    function requestSwitch(id) {
      if (busy || currentId === id || confirmDelete) return
      if (dirty) {
        setConfirmDiscard({ type: 'switch', id })
        setConfirmDelete(false)
        return
      }
      loadExisting(id)
    }

    async function save() {
      if (busy || mode === 'loading' || mode === 'failed') return
      const normalizedId = draft.id.trim()
      if (mode === 'new' && personas.some(item => item.id === normalizedId)) {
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
        const saved = await store.request({
          action: 'save',
          draft: { ...draft, id: normalizedId },
          expectedRevision: savingNew ? null : revision,
        }, controller.signal)
        if (!isCurrent(controller)) return
        applyDocument(saved)
        store.upsertLibraryPersona(saved)
        setBusyAction(null)
        setNotice(t('saved'))
        store.refreshLibrary().catch(() => {})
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
        await store.request({ action: 'delete', id: draft.id, expectedRevision: revision }, controller.signal)
        if (!isCurrent(controller)) return
        await store.refreshLibrary().catch(() => {})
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
      return h('label', { key, className: 'mpe-field' },
        h('span', { className: 'mpe-muted' }, label),
        control,
        hint ? h('span', { className: 'mpe-muted' }, hint) : null,
      )
    }

    const originText = originLabelFor(t, origin)
    const titleId = 'coreutils-persona-editor-title'
    const discardTitleId = 'coreutils-persona-discard-title'
    const selectorId = 'coreutils-persona-editor-select'
    const selectorDisabled = busy || confirmDelete
    const currentInLibrary = currentId !== null && personas.some(item => item.id === currentId)
    const selectOptions = []
    if (mode === 'new') {
      selectOptions.push(h('option', { key: NEW_PERSONA_OPTION, value: NEW_PERSONA_OPTION }, t('newUnsavedOption')))
    }
    if (currentId !== null && !currentInLibrary) {
      selectOptions.push(h('option', { key: `missing-${currentId}`, value: currentId },
        `${draft.name || currentId} (${currentId}) · ${t('missingLibraryItem')}`))
    }
    for (const item of personas) {
      const sourceLabel = originLabelFor(t, item.origin)
      const label = sourceLabel ? `${item.name} (${item.id}) · ${sourceLabel}` : `${item.name} (${item.id})`
      selectOptions.push(h('option', { key: `persona-${item.id}`, value: item.id }, label))
    }

    const header = h('div', { className: 'mpe-header' },
      h('div', { style: { alignItems: 'baseline', display: 'flex', flexWrap: 'wrap', gap: '8px 12px', minWidth: 0 } },
        h('span', {
          id: titleId,
          role: 'heading',
          'aria-level': 2,
          style: { fontSize: '17px', fontWeight: 600, lineHeight: '24px' },
        }, mode === 'new' ? t('newTitle') : t('editTitle')),
        originText !== null
          ? h('span', { className: 'mpe-muted', style: { whiteSpace: 'nowrap' } }, `${t('originLabel')} · ${originText}`)
          : null,
      ),
      h('div', { style: { display: 'flex', flexShrink: 0, gap: '8px' } },
        h('button', { type: 'button', className: 'mpe-btn', disabled: busy, onClick: requestNew }, t('newDocument')),
        h('button', { type: 'button', className: 'mpe-btn', disabled: busy, onClick: requestClose }, t('close')),
      ),
    )

    const selectorBar = h('div', { className: 'mpe-selector-bar' },
      h('label', { htmlFor: selectorId, className: 'mpe-field', style: { flex: 1, minWidth: 0 } },
        h('span', { className: 'mpe-muted' }, t('editorSelectLabel')),
        h('select', {
          id: selectorId,
          name: 'persona-editor-select',
          className: 'mpe-input',
          value: mode === 'new' ? NEW_PERSONA_OPTION : (currentId ?? ''),
          disabled: selectorDisabled,
          style: { cursor: selectorDisabled ? 'default' : 'pointer', padding: '6px 8px' },
          onChange: event => {
            const value = event.target.value
            if (value !== NEW_PERSONA_OPTION) requestSwitch(value)
          },
        }, selectOptions),
      ),
    )

    function renderFrame(content, footer) {
      return h('div', {
        className: 'meteo-persona mpe-backdrop',
        onMouseDown: event => {
          if (event.target === event.currentTarget) event.preventDefault()
        },
      },
        h('div', {
          ref: dialogRef,
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': titleId,
          tabIndex: -1,
          className: 'mpe-dialog',
        },
          header,
          selectorBar,
          content,
          footer,
          confirmDiscard !== null
            ? h('div', { className: 'mpe-confirm-backdrop' },
              h('div', {
                ref: confirmRef,
                tabIndex: -1,
                role: 'alertdialog',
                'aria-modal': 'true',
                'aria-labelledby': discardTitleId,
                className: 'mpe-confirm-dialog',
              },
                h('div', { id: discardTitleId, style: { fontSize: '15px', fontWeight: 600, lineHeight: '22px' } }, t('discardTitle')),
                h('p', { className: 'mpe-muted', style: { margin: '8px 0 16px' } },
                  confirmDiscard.type === 'switch' ? t('discardSwitchBody') : t('discardBody')),
                h('div', { style: { display: 'flex', gap: '8px', justifyContent: 'flex-end' } },
                  h('button', { type: 'button', className: 'mpe-btn', onClick: () => setConfirmDiscard(null) }, t('keepEditing')),
                  h('button', { type: 'button', className: 'mpe-btn mpe-btn-warn-solid', onClick: performDiscardAction }, t('discardChanges')),
                ),
              ),
            )
            : null,
        ),
      )
    }

    if (mode === 'loading') {
      return renderFrame(
        h('div', { className: 'mpe-muted', style: { flex: 1, padding: '24px 20px' } }, t('loadingDocument')),
        null,
      )
    }

    if (mode === 'failed') {
      return renderFrame(
        h('div', {
          role: 'alert',
          style: { display: 'flex', flex: 1, flexDirection: 'column', alignItems: 'flex-start', gap: '12px', padding: '24px 20px' },
        },
          h('span', { className: 'mpe-warn' }, error || t('requestFailed')),
          currentId !== null
            ? h('button', { type: 'button', className: 'mpe-btn', onClick: () => loadExisting(currentId) }, t('reload'))
            : null,
        ),
        null,
      )
    }

    const canDelete = mode === 'edit' && origin === 'user' && typeof revision === 'string'

    const formBody = h('div', { className: 'mpe-body' },
      mode === 'edit' && origin !== 'user'
        ? h('div', { className: 'mpe-muted' }, t('overrideHint'))
        : null,
      renderField('persona-id', t('docName'), h('input', {
        ref: mode === 'new' ? primaryFieldRef : undefined,
        type: 'text',
        name: 'persona-id',
        className: mode === 'edit' ? 'mpe-input is-readonly' : 'mpe-input',
        value: draft.id,
        readOnly: mode === 'edit',
        disabled: busy,
        spellCheck: false,
        autoComplete: 'off',
        placeholder: 'my-persona',
        onChange: event => updateField('id', event.target.value),
      }), mode === 'new' ? t('docNameHint') : null),
      renderField('persona-title', t('titleLabel'), h('input', {
        ref: mode === 'new' ? undefined : primaryFieldRef,
        type: 'text',
        name: 'persona-title',
        className: 'mpe-input',
        value: draft.name,
        disabled: busy,
        onChange: event => updateField('name', event.target.value),
      })),
      renderField('persona-description', t('descriptionLabel'), h('input', {
        type: 'text',
        name: 'persona-description',
        className: 'mpe-input',
        value: draft.description,
        disabled: busy,
        onChange: event => updateField('description', event.target.value),
      })),
      renderField('persona-body', t('bodyLabel'), h('textarea', {
        name: 'persona-body',
        className: 'mpe-input mpe-textarea',
        value: draft.body,
        disabled: busy,
        spellCheck: false,
        onChange: event => updateField('body', event.target.value),
      })),
      mode === 'edit' && origin !== 'user'
        ? h('div', { className: 'mpe-muted' }, t('readOnlyDelete'))
        : null,
    )

    const footer = h('div', { className: 'mpe-footer' },
      error
        ? h('div', {
          role: 'alert',
          className: 'mpe-warn',
          style: { alignItems: 'center', display: 'flex', gap: '10px', justifyContent: 'space-between' },
        },
          h('span', null, error),
          conflict && mode === 'edit'
            ? h('button', { type: 'button', className: 'mpe-btn', style: { flexShrink: 0 }, disabled: busy, onClick: requestReload }, t('reload'))
            : null,
        )
        : null,
      notice ? h('div', { role: 'status', className: 'mpe-muted' }, notice) : null,
      h('div', { style: { alignItems: 'center', display: 'flex', gap: '8px' } },
        h('button', {
          type: 'button',
          className: 'mpe-btn mpe-btn-primary',
          disabled: busy,
          onClick: save,
        }, busyAction === 'save' ? t('saving') : t('save')),
        h('button', {
          type: 'button',
          className: 'mpe-btn mpe-btn-warn',
          disabled: busy || !canDelete,
          onClick: remove,
        }, busyAction === 'delete' ? t('deleting') : confirmDelete ? t('deleteConfirm') : t('delete')),
      ),
      confirmDelete
        ? h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '8px' } },
          h('span', { className: 'mpe-warn' },
            dirty ? `${t('deleteUserConfirm')} ${t('unsavedDeleteHint')}` : t('deleteUserConfirm')),
          h('button', { type: 'button', className: 'mpe-btn', disabled: busy, onClick: () => setConfirmDelete(false) }, t('cancel')),
        )
        : null,
    )

    return renderFrame(formBody, footer)
  }

  return function PersonaEditorOverlay({ t, store }) {
    const editor = React.useSyncExternalStore(store.subscribeEditor, store.getEditorSnapshot)
    const library = React.useSyncExternalStore(store.subscribeLibrary, store.getLibrarySnapshot)
    React.useEffect(() => {
      if (editor !== null) store.refreshLibrary().catch(() => {})
    }, [editor, store])
    if (editor === null) return null
    return h(PersonaEditor, {
      key: editor.key,
      t,
      store,
      initialId: editor.initialId,
      personas: library.personas,
      onClose: store.closeEditor,
    })
  }
}
