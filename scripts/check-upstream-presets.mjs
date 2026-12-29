import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createAgentPreset } from '../assembly/upstream-presets.mjs'
import { renderPatchYaml } from '../assembly/render-patch.mjs'
import { loadDshHost } from '../tests/helpers/dsh-host.mjs'

const { host } = loadDshHost()
const { parseEntryYaml } = host('@deepseek-ai/cordis-plugin-include')
const file = host.resolve('@deepseek-ai/dsh-web-app/presets/ptc.patch.yml')
const upstream = parseEntryYaml(fs.readFileSync(file, 'utf8'), file)
  .flatMap(entry => entry.insert ?? [entry])
  .find(row => row.id === 'preset-ptc')
assert.ok(upstream, `Missing preset-ptc in ${file}`)
const [local] = parseEntryYaml(renderPatchYaml([createAgentPreset()]), 'assembly/upstream-presets.mjs')

// The kit supplies its own plan instructions even when using the built-in review controller.
function planConfig(preset) {
  const planning = preset.config.plugins.find(row => row.id === 'planning')
  return planning.config.find(row => row.id === 'plan-mode').config
}
planConfig(local).section = planConfig(upstream).section
assert.deepEqual(local, upstream)
console.log('Agent Mode baseline matches the installed DSH preset.')
