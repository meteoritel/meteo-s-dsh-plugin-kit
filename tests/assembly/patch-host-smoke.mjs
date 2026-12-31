import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { KIT_MANIFEST } from '../../kit.manifest.mjs'
import { PLAN_MODE_INSTRUCTIONS } from '../../assembly/upstream-presets.mjs'
import { loadDshHost } from '../helpers/dsh-host.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const { host } = loadDshHost()
const { applyEntryPatches, parseEntryYaml } = host('@deepseek-ai/cordis-plugin-include')

function loadYaml(filePath) {
  return parseEntryYaml(fs.readFileSync(filePath, 'utf8'), filePath)
}

const baseDir = path.dirname(host.resolve('@deepseek-ai/dsh-base/package.json'))
const webAppDir = path.dirname(host.resolve('@deepseek-ai/dsh-web-app/package.json'))

const basePatches = loadYaml(path.join(baseDir, 'cordis.patch.yml'))
const webPatches = loadYaml(path.join(webAppDir, 'cordis.patch.yml'))
const terminal = loadYaml(host.resolve('@deepseek-ai/dsh-experimental-terminal-bundle/cordis.patch.yml'))
const presetPatches = ['ptc', 'chat', 'standard', 'minimal']
  .flatMap(name => loadYaml(path.join(webAppDir, 'presets', `${name}.patch.yml`)))
const kitPatches = loadYaml(path.join(root, 'cordis.patch.yml'))
const base = applyEntryPatches([], [...basePatches, ...webPatches, ...presetPatches, ...terminal])
const original = new Map(structuredClone(base.data).map(row => [row.id, row]))
const warnings = []
const applied = applyEntryPatches(base.data, kitPatches, (...args) => warnings.push(args.join(' ')))
assert.deepEqual(warnings, [])

const byId = new Map(applied.data.map(entry => [entry.id, entry]))
for (const id of ['preset-chat', 'preset-standard', 'preset-minimal', 'pwsh-sandbox']) {
  assert.ok(original.has(id), id)
  assert.deepEqual(byId.get(id), original.get(id), id)
}
assert.equal(byId.get('meteo-persona')?.name, 'dsh-meteo-plugin-kit/persona')
assert.equal(byId.get('meteo-plan-api')?.name, 'dsh-meteo-plugin-kit/plan/api')
assert.equal(byId.get('meteo-running-sessions')?.name, 'dsh-meteo-plugin-kit/running-sessions')
assert.equal(byId.get(KIT_MANIFEST.clientAnchor.patchId)?.name, KIT_MANIFEST.packageName)
assert.equal(byId.get(KIT_MANIFEST.clientAnchor.patchId)?.group, true)
assert.ok(byId.get('optional-persistent-terminals').config.some(row => row.id === 'meteo-bash-terminal-global'))

const preset = byId.get('preset-ptc')
const upstream = original.get('preset-ptc')
const { plugins } = preset.config
assert.deepEqual(preset, { ...upstream, config: { ...upstream.config, plugins } })
const customized = new Set(['tool-bash', 'tool-pwsh', 'pwsh-shell', 'meteo-bash-shell', 'planning',
  'tool-fs', 'tool-fs-search', 'tool-registry-ptc'])
const unchanged = row => !customized.has(row.id)
assert.deepEqual(plugins.filter(unchanged), upstream.config.plugins.filter(unchanged))
for (const [id, subpath] of [['tool-fs', 'fs'], ['tool-fs-search', 'search'], ['tool-registry-ptc', 'registry']]) {
  const entry = upstream.config.plugins.find(row => row.id === id)
  assert.deepEqual(plugins.find(row => row.id === id), { ...entry, name: `dsh-meteo-plugin-kit/ptc/${subpath}` })
}
const planning = plugins.find(entry => entry.id === 'planning')
assert.deepEqual(planning.config.map(entry => entry.id), ['plan-mode', 'meteo-plan'])
assert.equal(planning.config[0].config.section.trimEnd(), PLAN_MODE_INSTRUCTIONS.trimEnd())
console.log('Host patch applied to Agent Mode without changing other presets')
