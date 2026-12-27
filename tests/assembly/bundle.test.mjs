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
  assert.equal(pkg.version, '2.0.1')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, './components/persona/anchor.js')
  assert.deepEqual(pkg.exports, {
    '.': './components/persona/anchor.js',
    './persona': './components/persona/index.js',
    './client': './components/persona/client.js',
    './ptc': './components/ptc/index.js',
    './ptc/search': './components/ptc/search.js',
    './bash/executor': './components/bash/executor.js',
    './bash/terminal': './components/bash/terminal.js',
    './personas/*.md': './components/persona/personas/*.md',
    './locale/*.json': './locale/*.json',
    './ptc/locale/*.json': './components/ptc/locale/*.json',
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
  assert.ok(pkg.peerDependencies['@deepseek-ai/dsh-tool-fs-search'])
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
    'components/ptc/schema.js',
    'components/ptc/search.js',
    'components/ptc/grep.js',
    'components/persona/anchor.js',
    'components/persona/index.js',
    'components/persona/plugin.js',
    'components/persona/runtime.js',
    'components/persona/catalog.js',
    'components/persona/state.js',
    'components/persona/client.js',
  ]
  for (const rel of files) {
    const result = spawnSync(process.execPath, ['--check', path.join(root, rel)], { encoding: 'utf8' })
    assert.equal(result.status, 0, `${rel}: ${result.stderr}`)
  }
})

test('components import only their own implementation and DSH packages', () => {
  for (const component of ['bash', 'ptc', 'persona']) {
    const dir = path.join(root, 'components', component)
    for (const name of fs.readdirSync(dir).filter((entry) => entry.endsWith('.js'))) {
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
  assert.match(client, /id: 'dsh-meteo-plugin-kit'/)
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
  vm.runInNewContext(read('components/persona/client.js'), {
    window: {
      __ModuleLoader__: {
        load(value) {
          definition = value
        },
      },
    },
  }, { filename: 'components/persona/client.js' })
  assert.equal(definition.id, 'dsh-meteo-plugin-kit')

  const plugin = definition.factory((id) => {
    assert.equal(id, 'react')
    return {}
  })

  let paneRegistration
  plugin.apply({
    effect(callback) {
      callback()
    },
    locale: {
      register() {
        return () => {}
      },
    },
    slots: {
      inject(_name, callback) {
        callback()
      },
      register(options) {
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
        description: '为 DSH 增加 Coreutils Bash 终端、PTC 工具参数修复与会话人格提示词。',
      },
      'components/persona/locale/zh.json': {
        title: '人格提示词',
        description: '按会话开启、关闭或切换人格提示词，支持自定义 Markdown 人格。',
      },
      'components/ptc/locale/zh.json': {
        title: 'PTC 工具修复',
        description: '修复不兼容的工具参数格式，并让 PTC 的 grep 支持字面量搜索。',
      },
      'components/bash/locale/zh.json': {
        title: 'Coreutils Bash 终端',
        description: '在 Windows 上运行带 Coreutils 的 Bash，并保留原生 PowerShell。',
      },
    },
    en: {
      'locale/en.json': {
        title: 'meteo的插件库',
        description: 'A DSH plugin library that adds a Coreutils Bash terminal, PTC tool-parameter fixes and session persona prompts.',
      },
      'components/persona/locale/en.json': {
        title: 'Persona prompts',
        description: 'Turns persona prompts on or off per session and switches between Markdown persona files.',
      },
      'components/ptc/locale/en.json': {
        title: 'PTC tool fix',
        description: 'Fixes incompatible tool parameter schemas and adds literal text search to grep in PTC.',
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

test('icon accessibility label and artwork are self-contained', () => {
  const icon = read('icon.svg')
  assert.match(icon, /viewBox="0 0 64 64"/)
  assert.match(icon, /aria-label="meteo的插件库"/)
  assert.ok(!/<(?:script|style|image|foreignObject)\b/i.test(icon))
  assert.ok(!/\son[a-z]+\s*=/i.test(icon))
})
