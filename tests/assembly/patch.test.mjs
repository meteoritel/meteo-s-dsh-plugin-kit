import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { buildPatchModel, renderPatchYaml } from '../../assembly/render-patch.mjs'
import { KIT_MANIFEST } from '../../kit.manifest.mjs'

const patchUrl = new URL('../../cordis.patch.yml', import.meta.url)
const model = buildPatchModel(KIT_MANIFEST)
const presets = model.filter(row => row.name === '@deepseek-ai/dsh-agent-preset')

const REMOVED_PACKAGES = [
  '@deepseek-ai/dsh-tool-executor-ptc',
  '@deepseek-ai/dsh-agent-tool-presentation',
  '@deepseek-ai/dsh-workflow-ptc',
  '@deepseek-ai/dsh-tool-workflow',
  '@deepseek-ai/dsh-tool-ralph',
]

const RETIRED_IDS = [
  'coreutils-tool-schema-guard',
  'coreutils-persona',
  'coreutils-terminal-global',
  'coreutils-terminal',
  'coreutils-bash-sandbox',
  'coreutils-bash-shell',
  'meteo-persona-section',
  'delegation',
]

function flattenRows(nodes) {
  const rows = []
  for (const node of nodes) {
    if (node.insert) {
      rows.push(...flattenRows(node.insert))
      continue
    }
    rows.push(node)
    if (node.group && Array.isArray(node.config)) {
      rows.push(...flattenRows(node.config))
    }
    if (Array.isArray(node.config?.plugins)) {
      rows.push(...flattenRows(node.config.plugins))
    }
  }
  return rows
}

test('the published patch is current after normalizing checkout line endings', () => {
  const expected = renderPatchYaml(model)
  const actual = fs.readFileSync(patchUrl, 'utf8').replace(/\r\n?/g, '\n')
  assert.equal(actual, expected, 'cordis.patch.yml is out of sync; run `npm run build:patch`')
})

test('YAML preserves string scalars that would otherwise parse as numbers, flags or mappings', () => {
  const patch = renderPatchYaml([{ id: '007', config: { label: 'off', text: 'a: b', enabled: false } }])
  assert.equal(patch.slice(patch.indexOf('- id:')), [
    "- id: '007'",
    '  config:',
    "    label: 'off'",
    "    text: 'a: b'",
    '    enabled: false',
    '',
  ].join('\n'))
})

test('root keeps the permission sandbox and client anchor without installing a global executor', () => {
  const pwshRoot = model.find(entry => entry.id === 'pwsh-sandbox')
  assert.deepEqual(pwshRoot, { id: 'pwsh-sandbox', name: '@deepseek-ai/dsh-pwsh-sandbox', disabled: false })

  const rootInsert = model.find(entry => !entry.id && Array.isArray(entry.insert))
  assert.equal(rootInsert.insert.some(entry => entry.id === 'meteo-bash-executor'), false)

  const anchor = rootInsert.insert.find(entry => entry.id === KIT_MANIFEST.clientAnchor.patchId)
  assert.deepEqual(anchor, {
    id: KIT_MANIFEST.clientAnchor.patchId,
    name: KIT_MANIFEST.packageName,
    group: true,
    config: [],
  })
})

test('no retired entry or workflow service is reintroduced into presets or groups', () => {
  const allRows = flattenRows(model)
  const rendered = renderPatchYaml(model)
  for (const retired of RETIRED_IDS) {
    assert.equal(allRows.some(row => row.id === retired), false, `retired row id still present: ${retired}`)
  }
  for (const pkg of REMOVED_PACKAGES) {
    assert.equal(rendered.includes(pkg), false, `removed package referenced: ${pkg}`)
  }
  assert.equal(rendered.includes('workflowEngine'), false)
  assert.equal(rendered.includes('persona-section'), false)
})

test('only executable presets are patched, preserving the slot reserved for chat', () => {
  assert.equal(model.some(entry => entry.id === 'preset-chat'), false)
  assert.deepEqual(
    presets.map(({ config }) => [config.id, config.order]).sort(),
    [['cordis', 5], ['minimal', 4], ['ptc', 3], ['standard', 1]],
  )
})

test('minimal pairs each persistent command with its own terminal, without plan or registry overrides', () => {
  const { plugins } = presets.find(row => row.config.id === 'minimal').config
  assert.deepEqual(plugins.filter(row => row.id === 'planning' || row.id.includes('registry')), [])
  const persistent = plugins.find(row => row.id === 'persistent-shell')
  assert.deepEqual(persistent.isolate, { terminals: true })
  const byId = Object.fromEntries(persistent.config.map(row => [row.id, row]))
  assert.equal(byId['meteo-bash-terminal'].name, 'dsh-meteo-plugin-kit/bash/terminal')
  for (const [dialect, id] of [['bash', 'meteo-bash-terminal'], ['pwsh', 'terminal-pwsh']]) {
    const terminal = byId[id].config
    assert.equal(terminal.shellDialect, dialect)
    assert.equal(terminal.backendType, `coreutils-${dialect}`)
    assert.equal(byId[`persistent-${dialect}`].config.backendType, terminal.backendType)
  }
})

test('one-shot shells are isolated and enhanced review runs behind the native plan controller', () => {
  for (const id of ['standard', 'ptc', 'cordis']) {
    const { plugins } = presets.find(row => row.config.id === id).config
    const groups = plugins.filter(row => row.isolate?.shell)
    assert.deepEqual(Object.fromEntries(groups.map(group => [group.id, group.config.map(row => row.name)])), {
      'pwsh-shell': ['@deepseek-ai/dsh-pwsh-sandbox', '@deepseek-ai/dsh-tool-pwsh'],
      'meteo-bash-shell': ['dsh-meteo-plugin-kit/bash/executor', '@deepseek-ai/dsh-tool-bash'],
    }, id)
    assert.equal(plugins.find(row => row.id === 'tool-pwsh').disabled, true, id)
    assert.equal(plugins.some(row => row.id === 'tool-bash'), false, id)
    const planning = plugins.find(row => row.id === 'planning')
    assert.deepEqual(planning.isolate, { planMode: true }, id)
    assert.deepEqual(planning.config.map(row => row.name), ['@deepseek-ai/dsh-plan-mode', 'dsh-meteo-plugin-kit/plan'], id)
    assert.equal(planning.config[1].config.mode, 'enhanced', id)
  }
})

test('only PTC replaces the native file and search providers and uses a program registry', () => {
  for (const id of ['standard', 'ptc', 'cordis']) {
    const { plugins } = presets.find(row => row.config.id === id).config
    const registries = plugins.filter(row => row.name.includes('registry')).map(row => row.name)
    const ptc = id === 'ptc'
    assert.deepEqual(registries, [ptc ? 'dsh-meteo-plugin-kit/ptc/registry' : 'dsh-meteo-plugin-kit/native/registry'], id)
    const files = plugins.filter(row => row.id === 'tool-fs').map(row => row.name)
    assert.deepEqual(files, [ptc ? 'dsh-meteo-plugin-kit/ptc/fs' : '@deepseek-ai/dsh-tool-fs'], id)
    const search = plugins.find(row => row.id === 'tool-fs-search')
    assert.equal(search.name, ptc ? 'dsh-meteo-plugin-kit/ptc/search' : '@deepseek-ai/dsh-tool-fs-search', id)
    assert.equal(search.config.sampleOverCapGlobResults, false, id)
  }
})
