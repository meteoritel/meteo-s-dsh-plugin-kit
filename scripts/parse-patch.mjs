import fs from 'node:fs'

const file = process.argv[2] ?? new URL('../cordis.patch.yml', import.meta.url)
const text = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n')
const requiredIds = [
  'pwsh-sandbox',
  'coreutils-bash-sandbox',
  'coreutils-terminal-global',
  'coreutils-tool-schema-guard',
  'preset-standard',
  'preset-ptc',
  'preset-minimal',
  'preset-cordis'
]

// Packages DSH no longer ships. A preset override that names one fails activation
// and the preset disappears from the roster, so fail the build instead.
const removedPackages = ['@deepseek-ai/dsh-tool-executor-ptc']

if (!/^\s*-\s+id:\s+pwsh-sandbox\b/m.test(text)) throw new Error('patch must be a YAML entry list')
if (!/^- id: pwsh-sandbox\n\s+name: '@deepseek-ai\/dsh-pwsh-sandbox'\n\s+disabled: false/m.test(text)) throw new Error('root pwsh sandbox must stay enabled for permission-presets')
const missing = requiredIds.filter(id => !new RegExp(`^\\s*- id: ${id}\\s*$`, 'm').test(text))
if (missing.length > 0) throw new Error(`missing patch entries: ${missing.join(', ')}`)
if ((text.match(/^\s+section: \|/m) ?? []).length !== 0) throw new Error('plan-mode text must use the shared YAML anchor')
if ((text.match(/section: &plan-mode-instructions \|/g) ?? []).length !== 1) throw new Error('patch must define one plan-mode anchor')
if ((text.match(/section: \*plan-mode-instructions/g) ?? []).length !== 2) throw new Error('patch must reuse plan-mode anchor twice')
if ((text.match(/name: '@deepseek-ai\/dsh-plugin-(?:manager|market)\/tools'\n\s+disabled: true/g) ?? []).length !== 0) throw new Error('profile plugin tools must use profileContext')

if ((text.match(/- id: coreutils-bash-sandbox\b/g) ?? []).length !== 3) throw new Error('coreutils bash executor must be declared once in standard, ptc, and cordis presets')
if ((text.match(/- id: coreutils-bash-shell\n\s+name: cordis:group\n\s+group: true\n\s+isolate:\n\s+shell: true/g) ?? []).length !== 3) throw new Error('coreutils bash executor must run in a preset-local shell isolation group')
if ((text.match(/- id: pwsh-shell\n\s+name: cordis:group\n\s+group: true\n\s+isolate:\n\s+shell: true/g) ?? []).length !== 3) throw new Error('pwsh executor must run in a separate preset-local shell isolation group')
if ((text.match(/- id: preset-pwsh-sandbox\b/g) ?? []).length !== 3) throw new Error('pwsh sandbox must be declared once in standard, ptc, and cordis presets')
if ((text.match(/- id: preset-tool-pwsh\b/g) ?? []).length !== 3) throw new Error('pwsh tool must be declared once in standard, ptc, and cordis presets')
if (/^- insert:\n\s+- id: coreutils-bash-sandbox\b/m.test(text)) throw new Error('coreutils bash executor must not be inserted in the root scope')
if ((text.match(/- insert:\n\s+- id: coreutils-tool-schema-guard\n\s+name: 'dsh-coreutils-bash\/tool-schema-guard'/g) ?? []).length !== 1) throw new Error('tool schema guard must be inserted once in the root scope')
if ((text.match(/- id: tool-bash\n\s+name: '@deepseek-ai\/dsh-tool-bash'/g) ?? []).length !== 3) throw new Error('tool-bash must be declared in each executable preset')
if ((text.match(/- id: pwsh-terminal\n\s+name: '@deepseek-ai\/dsh-terminal-bash'\n\s+config:\n\s+backendType: coreutils-pwsh\n\s+shellDialect: pwsh/g) ?? []).length !== 1) throw new Error('minimal must register one native pwsh terminal backend')
if ((text.match(/- id: persistent-pwsh\n\s+name: '@deepseek-ai\/dsh-tool-pwsh-persistent'/g) ?? []).length !== 1) throw new Error('minimal must expose one persistent pwsh tool')

for (const pkg of removedPackages) {
  if (text.includes(`name: '${pkg}'`)) throw new Error(`patch must not reference removed package ${pkg}`)
}

// DSH ships `chat` without any shell row, so overriding it would only replace an
// empty shell surface with a copied plugin list. It must stay upstream-owned.
if (/^- id: preset-chat\b/m.test(text)) throw new Error('the chat preset carries no shell row and must not be overridden')

// Overrides replace the whole config, so the roster positions must track the
// shipped presets: standard 1, chat 2, ptc 3, minimal 4, cordis 5.
const orders = [...text.matchAll(/^- id: (preset-[a-z]+)\n\s+name: '@deepseek-ai\/dsh-agent-preset'\n\s+config:\n(?:\s+[a-z]+:.*\n)*?\s+order: (\d+)/gm)]
  .map(m => [m[1], Number(m[2])])
const expectedOrders = [['preset-standard', 1], ['preset-ptc', 3], ['preset-minimal', 4], ['preset-cordis', 5]]
if (orders.length !== expectedOrders.length) throw new Error(`expected ${expectedOrders.length} preset overrides, found ${orders.length}`)
for (const [id, order] of expectedOrders) {
  const found = orders.find(([name]) => name === id)
  if (found === undefined) throw new Error(`missing preset override ${id}`)
  if (found[1] !== order) throw new Error(`${id} must use roster order ${order}, found ${found[1]}`)
}

console.log(JSON.stringify({ requiredIds, orders: Object.fromEntries(orders), bytes: Buffer.byteLength(text) }, null, 2))
