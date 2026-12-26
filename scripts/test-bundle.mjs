import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')
const pkg = JSON.parse(read('package.json'))

test('manifest anchors persona and client at the package root while keeping bash exports', () => {
  assert.equal(pkg.name, 'dsh-coreutils-bash')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, './persona.js')
  assert.equal(pkg.exports['.'], './persona.js')
  assert.equal(pkg.exports['./executor'], './executor.js')
  assert.equal(pkg.exports['./tool-schema-guard'], './tool-schema-guard.js')
  assert.equal(pkg.exports['./persona'], './persona.js')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-model-selection'])
  assert.ok(pkg.dependencies.zod)
  assert.ok(pkg.engines.dsh)
  for (const rel of ['cordis.patch.yml', 'README.md', 'README.en.md', 'client.js', 'persona.js', 'persona-plugin.js', 'persona-runtime.js', 'persona-catalog.js', 'persona-state.js', 'executor.js', 'tool-schema-guard.js']) {
    assert.ok(pkg.files.includes(rel), `files must include ${rel}`)
  }
  for (const rel of Object.values(pkg.exports)) {
    if (rel.includes('*')) continue
    assert.ok(fs.existsSync(path.join(root, rel)), `export target missing: ${rel}`)
  }
})

test('runtime modules pass syntax checks', () => {
  const files = ['executor.js', 'terminal.js', 'resolve.js', 'schema.js', 'tool-schema-guard.js', 'persona.js', 'persona-plugin.js', 'persona-runtime.js', 'persona-catalog.js', 'persona-state.js', 'client.js']
  for (const rel of files) {
    const result = spawnSync(process.execPath, ['--check', path.join(root, rel)], { encoding: 'utf8' })
    assert.equal(result.status, 0, `${rel}: ${result.stderr}`)
  }
})

test('client bundle uses the package id and persona projection contract', () => {
  const client = read('client.js')
  assert.match(client, /id: 'dsh-coreutils-bash'/)
  assert.match(client, /useProjection\('coreutilsPersona'\)/)
  assert.match(client, /\/coreutils-persona off/)
  assert.match(client, /\/coreutils-persona on /)
  assert.match(client, /\/coreutils-persona select /)
  assert.match(client, /PANE_KEY = 'coreutils-persona'/)
  assert.match(client, /LOCALE_NS = 'coreutils-persona'/)
  assert.match(client, /ctx\.slots\.inject\('conversation\.input\.model\.options'/)
  assert.match(client, /ctx\.slots\.inject\('conversation\.input\.model\.pane'/)
  assert.ok(!client.includes('@deepseek-ai/dsh-client-ui-primitives'))
  assert.ok(!client.includes('tool-schema-guard'))
})

test('display metadata and icon are self-contained', () => {
  for (const lang of ['zh', 'en']) {
    const messages = JSON.parse(read(`locale/${lang}.json`))
    assert.ok(messages.meta.title.length > 0)
    assert.ok(messages.meta.description.length > 0)
  }
  const icon = read('icon.svg')
  assert.match(icon, /viewBox="0 0 64 64"/)
  assert.ok(!/<(?:script|style|image|foreignObject)\b/i.test(icon))
  assert.ok(!/\son[a-z]+\s*=/i.test(icon))
})
