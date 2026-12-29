import { postJson } from '../../../shared/client/http.js'
import { LOCALE_NS, PANE_KEY, PERSONA_API_PATH } from '../protocol.js'
import zh from '../locale/zh.json' with { type: 'json' }
import en from '../locale/en.json' with { type: 'json' }
import { createPersonaEditor } from './editor.js'
import { createPersonaPanel } from './panel.js'
import { createPersonaClientStore } from './store.js'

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

export function installPersona(ctx, React) {
  const store = createPersonaClientStore((body, signal) => postJson(PERSONA_API_PATH, body, { signal }))
  const { PersonaMenuItem, PersonaPane } = createPersonaPanel(React)
  const PersonaEditorOverlay = createPersonaEditor(React)

  ctx.effect(() => ctx.locale.register(LOCALE_NS, { zh: zh.ui, en: en.ui }))
  ctx.effect(() => () => store.dispose())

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
    inject: sessionId => ({
      store,
      runCommand: line => runPersonaCommand(ctx, sessionId, line),
    }),
  }, PersonaPane))

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'coreutils-persona-editor',
    order: 150,
    locale: LOCALE_NS,
    inject: () => ({ store }),
  }, PersonaEditorOverlay))
}
