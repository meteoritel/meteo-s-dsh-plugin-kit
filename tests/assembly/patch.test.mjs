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

test('root keeps shared services and the client anchor without changing Host tools', () => {
  assert.deepEqual(model.filter(row => !row.insert).map(row => row.id), ['preset-ptc'])
  const rootInsert = model.find(entry => !entry.id && Array.isArray(entry.insert))
  assert.deepEqual(rootInsert.insert.map(row => row.id), [
    'meteo-persona', 'meteo-plan-api', 'meteo-running-sessions', KIT_MANIFEST.clientAnchor.patchId,
  ])
  assert.deepEqual(rootInsert.insert.find(row => row.id === 'meteo-running-sessions'), {
    id: 'meteo-running-sessions', name: 'dsh-meteo-plugin-kit/running-sessions',
  })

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

test('Agent Mode keeps the shipped order, computer use and profile-gated tools', () => {
  assert.deepEqual(presets.map(({ id, config }) => [id, config.id, config.order]), [['preset-ptc', 'ptc', 1]])
  const { plugins } = presets[0].config
  const byId = new Map(plugins.map(row => [row.id, row]))
  assert.deepEqual(byId.get('tool-cua').config, { exposedTool: 'cua' })
  assert.equal(byId.get('tool-cordis').name, '@deepseek-ai/dsh-tool-cordis')
  for (const id of ['tool-plugin-manager', 'tool-plugin-market']) {
    assert.equal(byId.get(id).disabled.code, "!ctx.get('profileContext')")
  }
})

test('Agent Mode isolates both one-shot shells and extends the plan controller', () => {
  const { plugins } = presets[0].config
  const groups = plugins.filter(row => row.isolate?.shell)
  assert.deepEqual(Object.fromEntries(groups.map(group => [group.id, group.config.map(row => row.name)])), {
    'pwsh-shell': ['@deepseek-ai/dsh-pwsh-sandbox', '@deepseek-ai/dsh-tool-pwsh'],
    'meteo-bash-shell': ['dsh-meteo-plugin-kit/bash/executor', '@deepseek-ai/dsh-tool-bash'],
  })
  assert.ok(!plugins.some(row => row.id === 'tool-pwsh' || row.id === 'tool-bash'))
  const planning = plugins.find(row => row.id === 'planning')
  assert.deepEqual(planning.isolate, { planMode: true })
  assert.deepEqual(planning.config.map(row => row.name), ['@deepseek-ai/dsh-plan-mode', 'dsh-meteo-plugin-kit/plan'])
  assert.equal(planning.config[1].config.mode, 'enhanced')
  const yaml = renderPatchYaml(model)
  assert.match(yaml, /section: \|\n +You are in plan mode/)
  assert.doesNotMatch(yaml, /native\/registry|persistent-shell|preset-(standard|cordis|minimal|chat)/)
})

test('Agent Mode replaces the file, search and program registry providers', () => {
  const { plugins } = presets[0].config
  const registries = plugins.filter(row => row.name.includes('registry')).map(row => row.name)
  assert.deepEqual(registries, ['dsh-meteo-plugin-kit/ptc/registry'])
  assert.equal(plugins.find(row => row.id === 'tool-fs').name, 'dsh-meteo-plugin-kit/ptc/fs')
  const search = plugins.find(row => row.id === 'tool-fs-search')
  assert.equal(search.name, 'dsh-meteo-plugin-kit/ptc/search')
  assert.equal(search.config.sampleOverCapGlobResults, false)
})
