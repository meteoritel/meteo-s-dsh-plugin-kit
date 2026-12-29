import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { deriveClientInject, deriveExpectedExports, KIT_MANIFEST } from '../../kit.manifest.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8')
const pkg = JSON.parse(read('package.json'))

function collectJsFiles(relDir) {
  const base = path.join(root, relDir)
  if (!fs.existsSync(base)) return []
  const files = []
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    const rel = path.posix.join(relDir, entry.name)
    if (entry.isDirectory()) files.push(...collectJsFiles(rel))
    else if (entry.isFile() && /\.(?:m?js)$/.test(entry.name)) files.push(rel)
  }
  return files.sort()
}

test('manifest and package.json stay synchronized across exports, client config and files', () => {
  assert.equal(pkg.name, KIT_MANIFEST.packageName)
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, KIT_MANIFEST.clientAnchor.entry)
  assert.deepEqual(pkg.exports, deriveExpectedExports(KIT_MANIFEST))
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, KIT_MANIFEST.clientBundle.platform)
  assert.equal(pkg.dsh.client.immediately, KIT_MANIFEST.clientBundle.immediately)
  assert.deepEqual(pkg.dsh.client.inject, [...KIT_MANIFEST.clientBundle.hostInject])
  assert.ok(pkg.dependencies.zod)
  assert.ok(pkg.engines.dsh)

  for (const rel of Object.values(pkg.exports)) {
    if (rel.includes('*')) continue
    assert.ok(fs.existsSync(path.join(root, rel)), `export target missing: ${rel}`)
  }

  for (const required of ['client/anchor.js', 'shared/**/*.js', 'components/**/*.js', 'dist/client.js', 'cordis.patch.yml', 'locale/*.json', 'icon.svg']) {
    assert.ok(pkg.files.includes(required), `package.json files must include ${required}`)
  }

  assert.equal(fs.existsSync(path.join(root, 'personas')), false, 'legacy root personas directory should not exist')
  assert.ok(fs.existsSync(path.join(root, 'components/persona/personas/default.md')))
})

test('all source, build and bundle modules pass syntax checks', () => {
  const files = [
    'kit.manifest.mjs',
    ...collectJsFiles('shared'),
    ...collectJsFiles('client'),
    ...collectJsFiles('components'),
    ...collectJsFiles('assembly'),
    ...collectJsFiles('scripts'),
    'dist/client.js',
  ]
  for (const rel of files) {
    const result = spawnSync(process.execPath, ['--check', path.join(root, rel)], { encoding: 'utf8' })
    assert.equal(result.status, 0, `${rel}: ${result.stderr}`)
  }
})

test('components keep strict isolation and only reach shared/ downward', () => {
  const componentsRoot = path.join(root, 'components')
  const sharedRoot = path.join(root, 'shared')
  const componentDirs = fs.readdirSync(componentsRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)

  assert.deepEqual(
    componentDirs.sort(),
    KIT_MANIFEST.components.map(component => path.basename(component.dir)).sort(),
    'every components/<dir> must be registered in kit.manifest.mjs',
  )

  for (const component of componentDirs) {
    const dir = path.join(componentsRoot, component)
    for (const rel of collectJsFiles(`components/${component}`)) {
      const file = path.join(root, rel)
      const source = fs.readFileSync(file, 'utf8')
      for (const match of source.matchAll(/(?:from\s+|import\s*\()\s*['"]([^'"]+)['"]/g)) {
        const specifier = match[1]
        if (!specifier.startsWith('.')) continue
        const target = path.resolve(path.dirname(file), specifier)
        const withinSelf = target.startsWith(`${dir}${path.sep}`)
        const withinShared = target.startsWith(`${sharedRoot}${path.sep}`)
        assert.ok(withinSelf || withinShared, `${rel} reaches outside its component and shared/ via ${specifier}`)
      }
    }
  }

  for (const rel of collectJsFiles('shared')) {
    const file = path.join(root, rel)
    const source = fs.readFileSync(file, 'utf8')
    for (const match of source.matchAll(/(?:from\s+|import\s*\()\s*['"]([^'"]+)['"]/g)) {
      const specifier = match[1]
      if (!specifier.startsWith('.')) continue
      const target = path.resolve(path.dirname(file), specifier)
      assert.ok(target.startsWith(`${sharedRoot}${path.sep}`), `${rel} must not depend outside shared/ (${specifier})`)
    }
  }
})

test('all locale dictionaries stay paired and cover referenced client UI keys', () => {
  const localeDirs = ['locale', ...KIT_MANIFEST.components.filter(c => c.localeDir).map(c => c.localeDir)]

  for (const localeDir of localeDirs) {
    const zh = JSON.parse(read(`${localeDir}/zh.json`))
    const en = JSON.parse(read(`${localeDir}/en.json`))
    assert.ok(zh.meta?.title && zh.meta?.description, `${localeDir}/zh.json requires meta.title and meta.description`)
    assert.ok(en.meta?.title && en.meta?.description, `${localeDir}/en.json requires meta.title and meta.description`)
    assert.equal(Boolean(zh.ui), Boolean(en.ui), `${localeDir} zh/en must agree on whether ui exists`)
    if (zh.ui) {
      assert.deepEqual(Object.keys(zh.ui).sort(), Object.keys(en.ui).sort(), `${localeDir} zh/en ui keys must match`)
      for (const [key, value] of Object.entries(zh.ui)) assert.ok(typeof value === 'string' && value.length > 0, `${localeDir}/zh.json ui.${key}`)
      for (const [key, value] of Object.entries(en.ui)) assert.ok(typeof value === 'string' && value.length > 0, `${localeDir}/en.json ui.${key}`)
    }
  }

  for (const component of KIT_MANIFEST.components) {
    if (!component.client || !component.localeDir) continue
    const en = JSON.parse(read(`${component.localeDir}/en.json`))
    assert.ok(en.ui, `${component.id} client component must define ui strings in ${component.localeDir}`)
    const clientFiles = collectJsFiles(`${component.dir}/client`)
    for (const rel of clientFiles) {
      const source = read(rel)
      for (const [, key] of source.matchAll(/\b(?:t|button)\(\s*'([a-zA-Z0-9_]+)'/g)) {
        assert.ok(Object.hasOwn(en.ui, key), `${rel} references missing locale key '${key}'`)
      }
    }
  }
})

function loadClientRunCommand(execute) {
  let definition
  const artifact = read(pkg.exports['./client'])
  assert.ok(!artifact.includes('@deepseek-ai/dsh-client-'))
  vm.runInNewContext(artifact, {
    TextEncoder,
    TextDecoder,
    window: {
      __ModuleLoader__: {
        load(value) {
          assert.equal(definition, undefined)
          definition = value
        },
      },
    },
  }, { filename: pkg.exports['./client'] })
  assert.equal(definition.id, KIT_MANIFEST.packageName)

  let requires = 0
  const plugin = definition.factory((id) => {
    requires++
    assert.equal(id, 'react')
    return {}
  })
  assert.equal(requires, 1)
  assert.deepEqual([...plugin.inject], deriveClientInject(KIT_MANIFEST))

  let paneRegistration
  const slots = new Map()
  let tab
  plugin.apply({
    inject(keys, install) {
      assert.deepEqual([...keys], ['sidebarRightTabs', 'sidebarRight'])
      install(this)
    },
    sidebarRightTabs: { register(value) { tab = value } },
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
  assert.equal(slots.get('conversation.chat.turnTail').id, `${KIT_MANIFEST.packageName}:plan`)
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

  await assert.rejects(runCommand('/coreutils-persona off'), error => error === failure)
})

test('client reports a generic failure when a command does not resolve', async () => {
  const runCommand = loadClientRunCommand(async () => ({ ok: true, value: undefined }))

  await assert.rejects(runCommand('/coreutils-persona unknown'), /Persona command failed/)
})

test('icon accessibility label and artwork are self-contained', () => {
  const icon = read('icon.svg')
  assert.match(icon, /viewBox="0 0 64 64"/)
  assert.match(icon, /aria-label="meteo的插件库"/)
  assert.ok(!/<(?:script|style|image|foreignObject)\b/i.test(icon))
  assert.ok(!/\son[a-z]+\s*=/i.test(icon))
})
