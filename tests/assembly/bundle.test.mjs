import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { buildSync } from 'esbuild'
import { deriveClientInject, deriveExpectedExports, KIT_MANIFEST } from '../../kit.manifest.mjs'
import { createElement } from '../plan/elements.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8')
const pkg = JSON.parse(read('package.json'))

test('manifest exports and the client entry resolve to files included in the package', () => {
  assert.equal(pkg.name, KIT_MANIFEST.packageName)
  assert.equal(pkg.main, KIT_MANIFEST.clientAnchor.entry)
  assert.deepEqual(pkg.exports, deriveExpectedExports(KIT_MANIFEST))
  assert.equal(pkg.dsh.client.platform, KIT_MANIFEST.clientBundle.platform)
  assert.equal(pkg.dsh.client.immediately, KIT_MANIFEST.clientBundle.immediately)
  assert.deepEqual(pkg.dsh.client.inject, KIT_MANIFEST.clientBundle.hostInject)

  const targets = new Set([pkg.dsh.bundle.patch, ...Object.values(pkg.exports), 'shared/**/*.js'])
  for (const pattern of targets) {
    const matches = fs.globSync(pattern.replace(/^\.\//, ''), { cwd: root })
    if (pattern.endsWith('/locale/*.json')) {
      assert.deepEqual(matches.map(file => path.basename(file)).sort(), ['en.json', 'zh.json'], pattern)
      for (const file of matches) {
        const { meta } = JSON.parse(read(file))
        assert.match(meta.title, /\S/, file)
        assert.match(meta.description, /\S/, file)
      }
    } else if (!pattern.includes('*')) {
      assert.deepEqual(matches, [path.normalize(pattern)], `unresolved export: ${pattern}`)
    } else if (pattern.endsWith('/*.md')) {
      assert.ok(matches.some(file => path.basename(file) === 'default.md'), pattern)
    }
    for (const file of matches) {
      if (file === 'package.json') continue
      assert.ok(pkg.files.some(glob => path.matchesGlob(file, glob)), `not published: ${file}`)
    }
  }
})

test('component dependencies stay local or shared, and shared has no upward dependencies', () => {
  const components = fs.readdirSync(path.join(root, 'components'), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => `components/${entry.name}`)
  assert.deepEqual(components.sort(), KIT_MANIFEST.components.map(component => component.dir).sort())

  const { metafile } = buildSync({
    absWorkingDir: root,
    entryPoints: fs.globSync(['components/**/*.js', 'shared/**/*.js'], { cwd: root }),
    platform: 'node', packages: 'external', format: 'esm', bundle: true,
    metafile: true, write: false, outdir: '.local/temp',
  })
  for (const [file, { imports }] of Object.entries(metafile.inputs)) {
    const component = components.find(dir => file.startsWith(`${dir}/`))
    for (const dependency of imports) {
      if (dependency.external || dependency.path.startsWith('shared/')) continue
      assert.ok(component && dependency.path.startsWith(`${component}/`), `${file} imports ${dependency.path}`)
    }
  }
})

function loadClient(scope, services = {}, { React = {}, ReactDOM = {}, document } = {}) {
  let definition
  vm.runInNewContext(read(pkg.exports['./client']), {
    TextEncoder, TextDecoder,
    document,
    window: { __ModuleLoader__: { load(value) { definition = value } } },
  }, { filename: pkg.exports['./client'] })
  const plugin = definition.factory(id => {
    if (id === 'react') return React
    if (id === 'react-dom') return ReactDOM
    throw new Error(`Unsupported client dependency: ${id}`)
  })
  const slots = new Map()
  const locales = new Map()
  let tab
  plugin.apply({
    sessions: { scope },
    inject(keys, install) { install(this) },
    remoteAccess: { whenAccess() {} },
    contextMenus: { register() { return () => {} } },
    sidebarRightTabs: { register(value) { tab = value } },
    on() {},
    effect(callback) { callback() },
    locale: {
      bind(namespace) { return key => locales.get(namespace).en[key] },
      register(namespace, strings) { locales.set(namespace, structuredClone(strings)) },
    },
    slots: {
      inject(name, register) {
        register()
        return () => slots.delete(name)
      },
      register(options, component) { slots.set(options.name, { ...options, component }) },
    },
    ...services,
  })
  return { id: definition.id, inject: [...plugin.inject], slots, tab, locales }
}

test('the built client registers the translations for each component', () => {
  const { id, inject, slots, tab, locales } = loadClient()
  assert.equal(id, pkg.name)
  assert.deepEqual(inject, deriveClientInject(KIT_MANIFEST))
  const pane = slots.get('conversation.input.model.pane')
  const sidebar = slots.get('sidebar.right.pane.tab')
  assert.equal(pane.key, slots.get('conversation.input.model.options').id)
  assert.equal(slots.get('conversation.chat.turnTail').id, `${id}:plan`)
  assert.equal(tab.kind, 'meteo-plan-file')
  assert.equal(sidebar.key, tab.id)
  assert.equal(tab.title(), locales.get(sidebar.locale).en.title)
  for (const retired of ['conversation.composer', 'conversation.input.dock', 'conversation.plan-review.actions']) {
    assert.equal(slots.has(retired), false, retired)
  }

  const byComponent = { persona: pane.locale, plan: sidebar.locale, 'running-sessions': 'meteo-running-sessions' }
  for (const [component, namespace] of Object.entries(byComponent)) {
    const registered = locales.get(namespace)
    assert.deepEqual(Object.keys(registered).sort(), ['en', 'zh'])
    assert.deepEqual(Object.keys(registered.en).sort(), Object.keys(registered.zh).sort(), component)
    for (const language of ['en', 'zh']) {
      const { ui } = JSON.parse(read(`components/${component}/locale/${language}.json`))
      assert.match(registered[language].title, /\S/, namespace)
      for (const [key, message] of Object.entries(ui)) {
        assert.match(message, /\S/, `${namespace}/${language}: ${key}`)
        assert.equal(registered[language][key], message, `${namespace}/${language}: ${key}`)
      }
    }
  }
})

test('running sessions follow the native component switch without remounting other features', async () => {
  const opened = []
  const moduleName = 'dsh-meteo-plugin-kit/running-sessions'
  const state = enabled => ({ ok: true, value: { entries: [{ moduleName, enabled }] } })
  let inventory = state(true)
  let dispose
  const listeners = new Map()
  const listen = (name, callback) => {
    listeners.set(name, callback)
    return () => listeners.delete(name)
  }
  const { slots } = loadClient(undefined, {
    uiWorkspace: { openSession: id => opened.push(id) },
    remoteAccess: {
      whenAccess(action, mount) {
        assert.equal(action, 'pluginInventory/list')
        dispose = mount()
      },
    },
    remote: { $on: listen, pluginInventory: { list: () => inventory } },
    on: listen,
  })
  await Promise.resolve()
  const layer = 'sidebar.session.action'
  const other = slots.get('conversation.input.model.pane')
  const refresh = listeners.get('plugin-manager/changed')
  assert.equal(slots.get(layer).locale, 'meteo-running-sessions')
  slots.get(layer).inject().openSession('another-workspace-session')
  assert.deepEqual(opened, ['another-workspace-session'])

  const stale = Promise.withResolvers()
  inventory = stale.promise
  const reconnect = listeners.get('connection/reset')()
  inventory = state(false)
  await refresh()
  stale.resolve(state(true))
  await reconnect
  assert.equal(slots.has(layer), false)
  assert.equal(slots.get('conversation.input.model.pane'), other)
  assert.ok(slots.has('sidebar.right.pane.tab'))

  inventory = state(true)
  await refresh()
  assert.ok(slots.has(layer))
  const lastRefresh = refresh()
  dispose()
  await lastRefresh
  assert.equal(slots.has(layer), false)
  assert.equal(listeners.has('plugin-manager/changed'), false)
  assert.equal(listeners.has('connection/reset'), false)
})

test('the built sidebar uses snapshot selectors and updates the same shortcut from running to unread to read', async () => {
  const navigation = { isConnected: true }
  let target = null
  const entries = [{ moduleName: 'dsh-meteo-plugin-kit/running-sessions', enabled: true }]
  const { slots } = loadClient(undefined, {
    remoteAccess: { whenAccess(action, mount) { return mount() } },
    remote: { $on() {}, pluginInventory: { list: () => ({ ok: true, value: { entries } }) } },
  }, {
    document: { querySelector: () => navigation },
    React: {
      Fragment: Symbol('Fragment'),
      createElement,
      useState() { return [target, next => { target = next }] },
      useLayoutEffect(effect) { effect() },
    },
    ReactDOM: {
      createPortal(section, container) {
        assert.equal(container, navigation)
        return section
      },
    },
  })
  await Promise.resolve()
  const { component: Layer } = slots.get('sidebar.session.action')
  const list = {
    ids: ['parent'],
    byId: { parent: { title: 'Parent', retainedBy: {}, running: false } },
    projectionsBySession: {},
  }
  let rows
  function render(status) {
    const layer = Layer({
      wide: true, children: 'New session', t: key => key,
      usePanelInfo: select => select({ activePanelId: null }),
      useSessionStatus: select => select(new Map([['parent', status]])),
      useWorkspaces: select => select({ archivedSessionIds: [] }),
      useSessions(select, equal) {
        const next = select(list)
        if (!rows || !equal(rows, next)) rows = next
        return rows
      },
    })
    assert.equal(layer.props.children[0], 'New session')
    return layer.props.children[1]
  }

  assert.equal(render({ running: true }), null)
  const button = section => section.props.children.find(child => child.type === 'button')
  const active = button(render({ running: true }))
  assert.equal(active.props.title, 'Parent')
  assert.equal(active.props['data-state'], 'running')
  const unread = button(render({ running: false, completionUnread: true }))
  assert.equal(unread.props['data-state'], 'unread')
  assert.equal(unread.props['aria-label'], 'Parent · unread')
  assert.equal(render({ running: false, completionUnread: false }), null)
})

function personaCommand(execute) {
  const selected = { remote: { commands: { execute } } }
  const { slots } = loadClient(sessionId => sessionId === 'selected' ? selected : undefined)
  return slots.get('conversation.input.model.pane').inject('selected').runCommand
}

test('persona commands execute in the selected session without attachments', async () => {
  const requests = []
  const runCommand = personaCommand(async (line, attachments) => {
    requests.push({ line, attachments: [...attachments] })
    return { ok: true, value: { commandId: 'cmd-1', result: { kind: 'success' } } }
  })
  await runCommand('/coreutils-persona on default')
  assert.deepEqual(requests, [{ line: '/coreutils-persona on default', attachments: [] }])
})

test('client surfaces command error text from RemoteResult values', async () => {
  const runCommand = personaCommand(async () => ({
    ok: true,
    value: { commandId: 'cmd-2', result: { kind: 'error', text: 'Persona file not found: missing' } },
  }))

  await assert.rejects(runCommand('/coreutils-persona on missing'), /Persona file not found: missing/)
})

test('client rethrows RemoteResult failures instead of mistaking them for success', async () => {
  const failure = Object.assign(new Error('Remote gateway unavailable'), { code: 'gateway/internal' })
  const runCommand = personaCommand(async () => ({ ok: false, error: failure }))

  await assert.rejects(runCommand('/coreutils-persona off'), error => error === failure)
})

test('client reports a generic failure when a command does not resolve', async () => {
  const runCommand = personaCommand(async () => ({ ok: true, value: undefined }))

  await assert.rejects(runCommand('/coreutils-persona unknown'), /Persona command failed/)
})
