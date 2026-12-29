import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')
const pkg = JSON.parse(read('package.json'))

test('manifest keeps one package with explicit component entries', () => {
  assert.equal(pkg.name, 'dsh-meteo-plugin-kit')
  assert.equal(pkg.version, '2.1.1')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, './components/persona/anchor.js')
  assert.deepEqual(pkg.exports, {
    '.': './components/persona/anchor.js',
    './persona': './components/persona/index.js',
    './client': './dist/client.js',
    './plan': './components/plan/index.js',
    './plan/api': './components/plan/http.js',
    './plan/api/locale/*.json': './components/plan/locale/*.json',
    './plan/locale/*.json': './components/plan/locale/*.json',
    './native/registry': './components/ptc/native-registry.js',
    './native/registry/locale/*.json': './components/ptc/locale/*.json',
    './ptc': './components/ptc/index.js',
    './ptc/registry': './components/ptc/registry.js',
    './ptc/search': './components/ptc/search.js',
    './bash/executor': './components/bash/executor.js',
    './bash/terminal': './components/bash/terminal.js',
    './personas/*.md': './components/persona/personas/*.md',
    './locale/*.json': './locale/*.json',
    './ptc/locale/*.json': './components/ptc/locale/*.json',
    './ptc/registry/locale/*.json': './components/ptc/locale/*.json',
    './ptc/search/locale/*.json': './components/ptc/locale/*.json',
    './persona/locale/*.json': './components/persona/locale/*.json',
    './bash/executor/locale/*.json': './components/bash/locale/*.json',
    './bash/terminal/locale/*.json': './components/bash/locale/*.json',
    './icon': './icon.svg',
    './package.json': './package.json',
  })
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-model-selection'])
  assert.ok(pkg.dependencies.zod)
  for (const peer of ['dsh-llm', 'dsh-scope', 'dsh-tools', 'dsh-sandbox']) {
    assert.ok(pkg.peerDependencies[`@deepseek-ai/${peer}`])
  }
  for (const file of ['components/plan/*.js', 'components/plan/client/*.js', 'components/plan/locale/*.json', 'dist/client.js']) {
    assert.ok(pkg.files.includes(file))
  }
  assert.ok(pkg.peerDependencies['@deepseek-ai/dsh-tool-fs-search'])
  assert.ok(pkg.peerDependencies['@deepseek-ai/dsh-tool-registry-ptc'])
  assert.ok(pkg.engines.dsh)
  for (const rel of ['cordis.patch.yml', 'README.md', 'README.en.md', 'icon.svg', 'locale/*.json', 'components/bash/*.js', 'components/bash/locale/*.json', 'components/ptc/*.js', 'components/ptc/locale/*.json', 'components/persona/*.js', 'components/persona/locale/*.json', 'components/persona/personas/*.md']) {
    assert.ok(pkg.files.includes(rel), `files must include ${rel}`)
  }
  for (const rel of Object.values(pkg.exports)) {
    if (rel.includes('*')) continue
    assert.ok(fs.existsSync(path.join(root, rel)), `export target missing: ${rel}`)
  }
  assert.ok(fs.existsSync(path.join(root, 'components/persona/personas/default.md')))
})

test('runtime modules pass syntax checks', () => {
  const files = [
    'components/bash/executor.js',
    'components/bash/terminal.js',
    'components/bash/resolve.js',
    'components/ptc/index.js',
    'components/ptc/native-registry.js',
    'components/ptc/permissions.js',
    'components/ptc/schema.js',
    'components/ptc/registry.js',
    'components/ptc/run-code.js',
    'components/ptc/search.js',
    'components/ptc/grep.js',
    'components/persona/anchor.js',
    'components/persona/index.js',
    'components/persona/plugin.js',
    'components/persona/runtime.js',
    'components/persona/catalog.js',
    'components/persona/state.js',
    'components/persona/client.js',
    ...fs.readdirSync(path.join(root, 'components/plan')).filter(name => name.endsWith('.js')).map(name => `components/plan/${name}`),
    'dist/client.js',
  ]
  for (const rel of files) {
    const result = spawnSync(process.execPath, ['--check', path.join(root, rel)], { encoding: 'utf8' })
    assert.equal(result.status, 0, `${rel}: ${result.stderr}`)
  }
})

test('components import only their own implementation and DSH packages', () => {
  for (const component of ['bash', 'ptc', 'persona', 'plan']) {
    const dir = path.join(root, 'components', component)
    for (const name of fs.readdirSync(dir, { recursive: true }).filter((entry) => entry.endsWith('.js'))) {
      const file = path.join(dir, name)
      const source = fs.readFileSync(file, 'utf8')
      for (const match of source.matchAll(/(?:from\s+|import\s*\()\s*['"]([^'"]+)['"]/g)) {
        const specifier = match[1]
        if (!specifier.startsWith('.')) continue
        const target = path.resolve(path.dirname(file), specifier)
        assert.ok(target.startsWith(`${dir}${path.sep}`), `${component}/${name} reaches another component through ${specifier}`)
      }
    }
  }
})

test('client bundle uses the package id and persona projection contract', () => {
  const client = read('components/persona/client.js')
  assert.match(client, /export function installPersona/)
  assert.ok(!client.includes('__ModuleLoader__'))
  assert.match(client, /useProjection\('coreutilsPersona'\)/)
  assert.match(client, /\/coreutils-persona off/)
  assert.match(client, /\/coreutils-persona on'\)/)
  assert.match(client, /action: 'list'/)
  assert.match(client, /refreshPersonaLibrary/)
  assert.match(client, /resolvePersonaLibraryState/)
  assert.match(client, /name: 'shell\.overlay'/)
  assert.match(client, /id: 'coreutils-persona-editor'/)
  assert.match(client, /confirmDiscard/)
  assert.match(client, /persona-editor-select/)
  assert.match(client, /requestSwitch/)
  assert.match(client, /discardSwitchBody/)
  assert.match(client, /role: 'dialog'/)
  assert.match(client, /\/coreutils-persona select /)
  assert.match(client, /PANE_KEY = 'coreutils-persona'/)
  assert.match(client, /LOCALE_NS = 'coreutils-persona'/)
  assert.match(client, /ctx\.slots\.inject\('conversation\.input\.model\.options'/)
  assert.match(client, /ctx\.slots\.inject\('conversation\.input\.model\.pane'/)
  assert.ok(!client.includes('@deepseek-ai/dsh-client-ui-primitives'))
})

function loadClientRunCommand(execute) {
  let definition
  const artifact = read(pkg.exports['./client'])
  assert.ok(!artifact.includes('@deepseek-ai/dsh-client-'))
  vm.runInNewContext(artifact, {
    TextEncoder, TextDecoder,
    window: {
      __ModuleLoader__: {
        load(value) {
          assert.equal(definition, undefined)
          definition = value
        },
      },
    },
  }, { filename: pkg.exports['./client'] })
  assert.equal(definition.id, 'dsh-meteo-plugin-kit')

  let requires = 0
  const plugin = definition.factory((id) => {
    requires++
    assert.equal(id, 'react')
    return {}
  })
  assert.equal(requires, 1)
  assert.deepEqual([...plugin.inject], ['slots', 'locale', 'sessions'])

  let paneRegistration
  const slots = new Map()
  let tab
  plugin.apply({
    inject(keys, install) {
      assert.deepEqual([...keys], ['sidebarRightTabs', 'sidebarRight'])
      install(this)
    },
    sidebarRightTabs: { register(definition) { tab = definition } },
    on(event, callback) {
      assert.equal(event, 'connection/reset')
      assert.equal(typeof callback, 'function')
    },
    effect(callback) {
      callback()
    },
    locale: {
      bind() { return key => key },
      register() {
        return () => {}
      },
    },
    slots: {
      inject(_name, callback) {
        callback()
      },
      register(options) {
        slots.set(options.name, options)
        if (options.name === 'conversation.input.model.pane') paneRegistration = options
        return () => {}
      },
    },
    sessions: {
      scope(sessionId) {
        assert.equal(sessionId, 'session-test')
        return { remote: { commands: { execute } } }
      },
    },
  })

  assert.equal(slots.has('conversation.composer'), false)
  assert.equal(slots.has('conversation.input.dock'), false)
  assert.equal(slots.get('conversation.chat.turnTail').id, 'dsh-meteo-plugin-kit:plan')
  assert.equal(tab.kind, 'meteo-plan-file')
  assert.equal(slots.get('sidebar.right.pane.tab').key, tab.id)
  assert.equal(slots.has('conversation.plan-review.actions'), false)
  return paneRegistration.inject('session-test').runCommand
}

test('client accepts successful RemoteResult command executions without reporting failure', async () => {
  const calls = []
  const runCommand = loadClientRunCommand(async (...args) => {
    calls.push(args)
    return { ok: true, value: { commandId: 'cmd-1', result: { kind: 'success' } } }
  })

  await runCommand('/coreutils-persona on default')
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], '/coreutils-persona on default')
  assert.equal(calls[0][1].length, 0)
  assert.equal(calls[0][2], undefined)
})

test('client surfaces command error text from RemoteResult values', async () => {
  const runCommand = loadClientRunCommand(async () => ({
    ok: true,
    value: { commandId: 'cmd-2', result: { kind: 'error', text: 'Persona file not found: missing' } },
  }))

  await assert.rejects(runCommand('/coreutils-persona on missing'), /Persona file not found: missing/)
})

test('client rethrows RemoteResult failures instead of mistaking them for success', async () => {
  const failure = Object.assign(new Error('Remote gateway unavailable'), { code: 'gateway/internal' })
  const runCommand = loadClientRunCommand(async () => ({ ok: false, error: failure }))

  await assert.rejects(runCommand('/coreutils-persona off'), (error) => error === failure)
})

test('client reports a generic failure when a command does not resolve', async () => {
  const runCommand = loadClientRunCommand(async () => ({ ok: true, value: undefined }))

  await assert.rejects(runCommand('/coreutils-persona unknown'), /Persona command failed/)
})

test('display metadata names each visible function in plain language', () => {
  const expected = {
    zh: {
      'locale/zh.json': {
        title: 'meteo的插件库',
        description: '为 DSH 提供 Coreutils Bash 终端、按会话权限调整的工具声明、PTC 工具修复、人格提示词和可选的计划审阅。',
      },
      'components/persona/locale/zh.json': {
        title: '人格提示词',
        description: '按会话开启、关闭或切换人格提示词，支持自定义 Markdown 人格。',
      },
      'components/ptc/locale/zh.json': {
        title: '工具声明与 PTC 修复',
        description: '完全权限下隐藏标准和创造模式原生工具及 PTC 的 run_code 提权参数。修复不兼容的工具参数格式，支持 PTC 的 grep 字面量搜索。',
      },
      'components/bash/locale/zh.json': {
        title: 'Coreutils Bash 终端',
        description: '在 Windows 上运行带 Coreutils 的 Bash，并保留原生 PowerShell。',
      },
    },
    en: {
      'locale/en.json': {
        title: 'meteo的插件库',
        description: 'Adds Coreutils Bash, session-aware tool schemas, PTC fixes, persona prompts and optional plan reviews to DSH.',
      },
      'components/persona/locale/en.json': {
        title: 'Persona prompts',
        description: 'Turns persona prompts on or off per session and switches between Markdown persona files.',
      },
      'components/ptc/locale/en.json': {
        title: 'Tool schemas and PTC fixes',
        description: 'Hides escalation parameters for native tools in Standard and Creator modes and for PTC run_code in full-access sessions. Fixes incompatible schemas and adds literal search to PTC grep.',
      },
      'components/bash/locale/en.json': {
        title: 'Coreutils Bash terminal',
        description: 'Runs Bash with Microsoft Coreutils on Windows while keeping native PowerShell available.',
      },
    },
  }
  for (const languages of Object.values(expected)) {
    for (const [rel, meta] of Object.entries(languages)) {
      assert.deepEqual(JSON.parse(read(rel)), { meta })
    }
  }
})

test('plan dictionaries match and include reader and entry labels', () => {
  const zh = JSON.parse(read('components/plan/locale/zh.json'))
  const en = JSON.parse(read('components/plan/locale/en.json'))
  assert.deepEqual(Object.keys(zh.ui).sort(), Object.keys(en.ui).sort())
  for (const { meta, ui } of [zh, en]) {
    assert.ok(meta.title && meta.description && ui.approve && ui.revise && ui.conflict && ui.rebind && ui.cardMeta && ui.open)
    assert.ok(!('privacy' in ui))
    for (const filename of ['viewer.js', 'card.js']) {
      for (const [, key] of read(`components/plan/client/${filename}`).matchAll(/\b(?:t|button)\('([a-zA-Z]+)'/g)) assert.ok(ui[key], key)
    }
  }
})

test('icon accessibility label and artwork are self-contained', () => {
  const icon = read('icon.svg')
  assert.match(icon, /viewBox="0 0 64 64"/)
  assert.match(icon, /aria-label="meteo的插件库"/)
  assert.ok(!/<(?:script|style|image|foreignObject)\b/i.test(icon))
  assert.ok(!/\son[a-z]+\s*=/i.test(icon))
})
