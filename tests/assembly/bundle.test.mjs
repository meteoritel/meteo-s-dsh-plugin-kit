import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { buildSync } from 'esbuild'
import { deriveClientInject, deriveExpectedExports, KIT_MANIFEST } from '../../kit.manifest.mjs'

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

function loadClient(scope) {
  let definition
  vm.runInNewContext(read(pkg.exports['./client']), {
    TextEncoder, TextDecoder,
    window: { __ModuleLoader__: { load(value) { definition = value } } },
  }, { filename: pkg.exports['./client'] })
  const plugin = definition.factory(id => {
    if (id !== 'react') throw new Error(`Unsupported client dependency: ${id}`)
    return {}
  })
  const slots = new Map()
  const locales = new Map()
  let tab
  plugin.apply({
    sessions: { scope },
    inject(keys, install) { install(this) },
    contextMenus: { register() { return () => {} } },
    sidebarRightTabs: { register(value) { tab = value } },
    on() {},
    effect(callback) { callback() },
    locale: {
      bind(namespace) { return key => locales.get(namespace).en[key] },
      register(namespace, strings) { locales.set(namespace, structuredClone(strings)) },
    },
    slots: {
      inject(name, register) { register() },
      register(options) { slots.set(options.name, options) },
    },
  })
  return { id: definition.id, inject: [...plugin.inject], slots, tab, locales }
}

test('the built client wires the persona pane and plan tab to their registered translations', () => {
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

  const byComponent = { persona: pane.locale, plan: sidebar.locale }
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
