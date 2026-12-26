import fs from 'node:fs'

const file = process.argv[2] ?? new URL('../cordis.patch.yml', import.meta.url)
const text = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n')
const norm = text.replace(/"/g, "'")

const requiredIds = [
  'pwsh-sandbox',
  'coreutils-bash-sandbox',
  'coreutils-terminal-global',
  'coreutils-tool-schema-guard',
  'coreutils-persona',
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
assert(count(/section: &plan-mode-instructions\b/g) === 1, 'patch must define one plan-mode anchor')
assert(count(/section: \*plan-mode-instructions/g) === 2, 'patch must reuse plan-mode anchor twice')

expectLeafCount('tool-plugin-manager', 3).forEach((block) => assert(block.includes('profileContext'), 'profile plugin-manager tools must be gated by profileContext'))
expectLeafCount('coreutils-tool-schema-guard', 1).forEach((block) => assert(/name:\s*['"]?dsh-coreutils-bash\/tool-schema-guard['"]?/.test(block), 'tool schema guard must reference its exported module'))
expectLeafCount('coreutils-persona', 1).forEach((block) => assert(/name:\s*['"]?dsh-coreutils-bash['"]?\s*$/.test(block), 'persona component must use the bare package name as the client bundle anchor'))
expectLeafCount('coreutils-persona-section', 0)
assert(!norm.includes('persona-section'), 'persona component must not add preset-local section overrides')
expectLeafCount('coreutils-terminal-global', 1).forEach((block) => assert(/name:\s*['"]?dsh-coreutils-bash\/terminal['"]?/.test(block), 'global terminal row must reference the plugin terminal backend'))
expectLeafCount('coreutils-terminal', 1).forEach((block) => assert(/name:\s*['"]?dsh-coreutils-bash\/terminal['"]?/.test(block), 'minimal must mount coreutils persistent terminal backend'))
expectLeafCount('coreutils-bash-sandbox', 3)
expectLeafCount('preset-pwsh-sandbox', 3)
expectLeafCount('preset-tool-pwsh', 3)
expectLeafCount('progress-updates', 3)
expectLeafCount('tool-bash', 3).forEach((block) => assert(block.includes("'@deepseek-ai/dsh-tool-bash'"), 'tool-bash must be declared in each executable preset'))
expectLeafCount('tool-registry-ptc', 1)
expectLeafCount('terminal-pwsh', 1).forEach((block) => {
  assert(block.includes('backendType: coreutils-pwsh') && block.includes('shellDialect: pwsh'), 'minimal must register one native pwsh terminal backend')
})
expectLeafCount('persistent-pwsh', 1).forEach((block) => assert(block.includes('backendType: coreutils-pwsh'), 'minimal must expose one persistent pwsh tool'))

assert(count(/^\s+- id: coreutils-bash-shell\n\s+name: cordis:group\n\s+group: true\n\s+isolate:\n\s+shell: true/gm) === 3, 'coreutils bash executor must run in a preset-local shell isolation group')
assert(count(/^\s+- id: pwsh-shell\n\s+name: cordis:group\n\s+group: true\n\s+isolate:\n\s+shell: true/gm) === 3, 'pwsh executor must run in a separate preset-local shell isolation group')
assert(!/^- insert:\n\s+- id: coreutils-bash-sandbox/m.test(norm), 'coreutils bash executor must not be inserted in the root scope')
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
