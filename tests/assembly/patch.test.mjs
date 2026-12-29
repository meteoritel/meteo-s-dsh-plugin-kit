import fs from 'node:fs'

const file = process.argv[2] ?? new URL('../../cordis.patch.yml', import.meta.url)
const text = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n')
const norm = text.replace(/"/g, "'")

const requiredIds = [
  'pwsh-sandbox',
  'meteo-bash-executor',
  'meteo-bash-terminal-global',
  'meteo-ptc-schema',
  'meteo-persona',
  'meteo-persona-client-anchor',
  'preset-standard',
  'preset-ptc',
  'preset-minimal',
  'preset-cordis'
]

const removedPackages = [
  '@deepseek-ai/dsh-tool-executor-ptc',
  '@deepseek-ai/dsh-agent-tool-presentation',
  '@deepseek-ai/dsh-workflow-ptc',
  '@deepseek-ai/dsh-tool-workflow',
  '@deepseek-ai/dsh-tool-ralph'
]

const lines = norm.split('\n')
const count = (pattern) => (norm.match(pattern) ?? []).length
const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}

function leafBlocks(id) {
  const blocks = []
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)- id: (\S+)\s*$/)
    if (!m || m[2] !== id) continue
    const body = [lines[i]]
    for (let j = i + 1; j < lines.length; j++) {
      if (/^\s*- id:/.test(lines[j]) || /^- /.test(lines[j])) break
      body.push(lines[j])
    }
    blocks.push(body.join('\n'))
  }
  return blocks
}

function expectLeafCount(id, expected) {
  const found = leafBlocks(id)
  assert(found.length === expected, `expected ${expected} entry(ies) for ${id}, found ${found.length}`)
  return found
}

assert(/^- id: pwsh-sandbox\n\s+name: '@deepseek-ai\/dsh-pwsh-sandbox'\n\s+disabled: false/m.test(norm), 'root pwsh sandbox must stay enabled for permission-presets')

const missing = requiredIds.filter((id) => !new RegExp(`^\\s*- id: ${id}\\s*$`, 'm').test(norm))
assert(missing.length === 0, `missing patch entries: ${missing.join(', ')}`)
for (const retired of ['coreutils-tool-schema-guard', 'coreutils-persona', 'coreutils-terminal-global', 'coreutils-terminal', 'coreutils-bash-sandbox', 'coreutils-bash-shell']) {
  assert(leafBlocks(retired).length === 0, `retired component row still present: ${retired}`)
}
assert(count(/section: &plan-mode-instructions\b/g) === 1, 'patch must define one plan-mode anchor')
assert(count(/section: \*plan-mode-instructions/g) === 2, 'patch must reuse plan-mode anchor twice')
expectLeafCount('meteo-plan', 3)
expectLeafCount('meteo-plan-api', 1)
expectLeafCount('plan-mode', 3)
expectLeafCount('meteo-native-registry', 2)
assert(count(/name: dsh-meteo-plugin-kit\/native\/registry$/gm) === 2, 'native roots must remain preset-local')
for (const id of ['standard', 'ptc', 'cordis', 'minimal']) {
  const preset = norm.split(`- id: preset-${id}\n`)[1].split(/^-/m)[0]
  const nativeRoot = /^      - id: meteo-native-registry\n        name: dsh-meteo-plugin-kit\/native\/registry$/m
  assert(nativeRoot.test(preset) === (id === 'standard' || id === 'cordis'), `${id}: unexpected native registry placement`)
  assert(!preset.includes('@deepseek-ai/dsh-tool-registry-native'), `${id}: duplicate native root`)
  if (id === 'minimal') {
    assert(!preset.includes('meteo-plan'), 'minimal must not take over review')
    continue
  }
  const group = preset.split('      - id: planning\n')[1].split(/^      - id:/m)[0]
  assert(group.startsWith("        name: cordis:group\n        group: true\n        isolate:\n          planMode: true\n        config:\n          - id: plan-mode\n            name: '@deepseek-ai/dsh-plan-mode'\n"), `${id}: native controller must own planning`)
  assert(group.match(/^          - id:/gm).length === 2, `${id}: unexpected controller or wrapper`)
  assert(group.endsWith('          - id: meteo-plan\n            name: dsh-meteo-plugin-kit/plan\n            config:\n              mode: enhanced\n'), `${id}: enhanced review must sit beside the controller`)
}

expectLeafCount('tool-plugin-manager', 3).forEach((block) => assert(block.includes('profileContext'), 'profile plugin-manager tools must be gated by profileContext'))
expectLeafCount('meteo-ptc-schema', 1).forEach((block) => assert(/name:\s*['"]?dsh-meteo-plugin-kit\/ptc['"]?/.test(block), 'PTC component must reference its exported module'))
expectLeafCount('meteo-persona', 1).forEach((block) => assert(/name:\s*['"]?dsh-meteo-plugin-kit\/persona['"]?\s*$/.test(block), 'persona Host component must use its own entry so its row reads component metadata'))
expectLeafCount('meteo-persona-client-anchor', 1).forEach((block) => {
  assert(/name:\s*['"]?dsh-meteo-plugin-kit['"]?\s*$/m.test(block), 'client anchor must use the bare package name')
  assert(/\bgroup:\s*true\b/.test(block), 'client anchor must stay hidden from the component list')
  assert(/\bconfig:\s*\[\]\s*$/.test(block), 'client anchor group must have an empty entry list')
})
expectLeafCount('meteo-persona-section', 0)
assert(!norm.includes('persona-section'), 'persona component must not add preset-local section overrides')
expectLeafCount('meteo-bash-terminal-global', 1).forEach((block) => assert(/name:\s*['"]?dsh-meteo-plugin-kit\/bash\/terminal['"]?/.test(block), 'global terminal row must reference the Bash terminal backend'))
expectLeafCount('meteo-bash-terminal', 1).forEach((block) => assert(/name:\s*['"]?dsh-meteo-plugin-kit\/bash\/terminal['"]?/.test(block), 'minimal must mount the Bash persistent terminal backend'))
expectLeafCount('meteo-bash-executor', 3).forEach((block) => assert(/name:\s*['"]?dsh-meteo-plugin-kit\/bash\/executor['"]?/.test(block), 'preset executor rows must reference the Bash executor'))
expectLeafCount('preset-pwsh-sandbox', 3)
expectLeafCount('preset-tool-pwsh', 3)
expectLeafCount('progress-updates', 3)
expectLeafCount('tool-bash', 3).forEach((block) => assert(block.includes("'@deepseek-ai/dsh-tool-bash'"), 'tool-bash must be declared in each executable preset'))
const ptcPreset = norm.slice(norm.indexOf('- id: preset-ptc\n'), norm.indexOf('- id: preset-minimal\n'))
const [registry] = expectLeafCount('tool-registry-ptc', 1)
assert(ptcPreset.includes(registry) && registry.includes('name: dsh-meteo-plugin-kit/ptc/registry'), 'ptc must mount the session-aware registry')
const searchAdapter = 'dsh-meteo-plugin-kit/ptc/search'
assert(count(/name: dsh-meteo-plugin-kit\/ptc\/search$/gm) === 1, 'search adapter must be mounted once')
for (const block of expectLeafCount('tool-fs-search', 3)) {
  const expected = ptcPreset.includes(block) ? searchAdapter : '@deepseek-ai/dsh-tool-fs-search'
  assert(block.includes(`name: ${expected}`) || block.includes(`name: '${expected}'`), `wrong search plugin: ${block}`)
  assert(block.includes('sampleOverCapGlobResults: false'), 'search must retain the preset glob ordering')
}
expectLeafCount('terminal-pwsh', 1).forEach((block) => {
  assert(block.includes('backendType: coreutils-pwsh') && block.includes('shellDialect: pwsh'), 'minimal must register one native pwsh terminal backend')
})
expectLeafCount('persistent-pwsh', 1).forEach((block) => assert(block.includes('backendType: coreutils-pwsh'), 'minimal must expose one persistent pwsh tool'))

assert(count(/^\s+- id: meteo-bash-shell\n\s+name: cordis:group\n\s+group: true\n\s+isolate:\n\s+shell: true/gm) === 3, 'Bash executor must run in a preset-local shell isolation group')
assert(count(/^\s+- id: pwsh-shell\n\s+name: cordis:group\n\s+group: true\n\s+isolate:\n\s+shell: true/gm) === 3, 'pwsh executor must run in a separate preset-local shell isolation group')
assert(!/^- insert:\n\s+- id: meteo-bash-executor/m.test(norm), 'Bash executor must not be inserted in the root scope')
assert(!/^\s+workflowEngine\s*:/m.test(norm), 'preset overrides must not declare removed workflowEngine isolation')
assert(leafBlocks('delegation').length === 0, 'preset overrides must keep subagent rows top-level without the retired delegation group')
for (const pkg of removedPackages) {
  assert(!text.includes(pkg), `patch must not reference removed package ${pkg}`)
}
assert(!/^- id: preset-chat\b/m.test(norm), 'the chat preset carries no shell row and must not be overridden')

const orders = [...norm.matchAll(/^- id: (preset-[a-z]+)\n\s+name: '@deepseek-ai\/dsh-agent-preset'\n\s+config:\n\s+id: [a-z]+\n\s+order: (\d+)/gm)].map((m) => [m[1], Number(m[2])])
const expectedOrders = [['preset-standard', 1], ['preset-ptc', 3], ['preset-minimal', 4], ['preset-cordis', 5]]
assert(orders.length === expectedOrders.length, `expected ${expectedOrders.length} preset overrides, found ${orders.length}`)
for (const [id, order] of expectedOrders) {
  const found = orders.find(([name]) => name === id)
  assert(found !== undefined, `missing preset override ${id}`)
  assert(found[1] === order, `${id} must use roster order ${order}, found ${found[1]}`)
}

console.log(JSON.stringify({ requiredIds, orders: Object.fromEntries(orders), removedPackagesChecked: removedPackages.length }, null, 2))
