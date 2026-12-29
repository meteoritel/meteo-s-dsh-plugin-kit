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
const presetPatches = ['standard', 'ptc', 'minimal', 'cordis', 'chat']
  .map(name => loadYaml(path.join(webAppDir, 'presets', `${name}.patch.yml`)))
  .flat()
const kitPatches = loadYaml(path.join(root, 'cordis.patch.yml'))

const baseComposition = applyEntryPatches([], [...basePatches, ...webPatches, ...presetPatches])
const chat = structuredClone(baseComposition.data.find(row => row.id === 'preset-chat'))
assert.equal(chat.config.id, 'chat')

const kitWarnings = []
const applied = applyEntryPatches(baseComposition.data, kitPatches, (...args) => {
  kitWarnings.push(args.join(' '))
})

const unexpectedWarnings = kitWarnings.filter(msg => !msg.includes('optional-persistent-terminals'))
assert.deepEqual(unexpectedWarnings, [], `unexpected patch warnings: ${unexpectedWarnings.join('\n')}`)

const byId = new Map(applied.data.map(entry => [entry.id, entry]))
assert.equal(byId.get('pwsh-sandbox')?.disabled, false)
assert.equal(byId.get('meteo-ptc-schema')?.name, 'dsh-meteo-plugin-kit/ptc')
assert.equal(byId.get('meteo-persona')?.name, 'dsh-meteo-plugin-kit/persona')
assert.equal(byId.get('meteo-plan-api')?.name, 'dsh-meteo-plugin-kit/plan/api')
assert.equal(byId.get(KIT_MANIFEST.clientAnchor.patchId)?.name, KIT_MANIFEST.packageName)
assert.equal(byId.get(KIT_MANIFEST.clientAnchor.patchId)?.group, true)

for (const id of ['standard', 'ptc', 'cordis']) {
  const preset = byId.get(`preset-${id}`)
  const plugins = preset.config.plugins
  const files = plugins.find(entry => entry.id === 'tool-fs')
  assert.equal(files.name, id === 'ptc' ? 'dsh-meteo-plugin-kit/ptc/fs' : '@deepseek-ai/dsh-tool-fs')
  const upstream = baseComposition.data.find(row => row.id === preset.id).config.plugins
  assert.deepEqual(files.config, upstream.find(entry => entry.id === 'tool-fs').config)
  assert.ok(plugins.some(entry => entry.id === 'meteo-bash-shell' && entry.group === true), `${id}: missing meteo-bash-shell`)
  assert.ok(plugins.some(entry => entry.id === 'pwsh-shell' && entry.group === true), `${id}: missing pwsh-shell`)
  const planning = plugins.find(entry => entry.id === 'planning')
  assert.deepEqual(planning.config.map(entry => entry.id), ['plan-mode', 'meteo-plan'])
  assert.equal(planning.config[0].config.section.trimEnd(), PLAN_MODE_INSTRUCTIONS.trimEnd(), id)
  const manager = plugins.find(entry => entry.id === 'tool-plugin-manager')
  assert.deepEqual(manager.disabled, { __jsExpr: "!ctx.get('profileContext')" }, id)
}

assert.deepEqual(byId.get('preset-chat'), chat, 'the chat preset must survive unchanged')
console.log('Host cordis.patch.yml parse and applyPatches verification passed')
