import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { buildPatchModel, renderPatchYaml } from '../../assembly/render-patch.mjs'
import { PLAN_MODE_ANCHOR } from '../../assembly/upstream-presets.mjs'
import { KIT_MANIFEST } from '../../kit.manifest.mjs'

const patchUrl = new URL('../../cordis.patch.yml', import.meta.url)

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

test('cordis.patch.yml matches the manifest-rendered output byte for byte', () => {
  const model = buildPatchModel(KIT_MANIFEST)
  const expected = renderPatchYaml(model)
  const actual = fs.readFileSync(patchUrl, 'utf8').replace(/\r\n?/g, '\n')
  assert.equal(actual, expected, 'cordis.patch.yml is out of sync; run `npm run build:patch`')
})

test('patch model satisfies root, preset isolation, registry and safety invariants', () => {
  const model = buildPatchModel(KIT_MANIFEST)
  const allRows = flattenRows(model)
  const rendered = renderPatchYaml(model)

  const pwshRoot = model.find(entry => entry.id === 'pwsh-sandbox')
  assert.deepEqual(pwshRoot, { id: 'pwsh-sandbox', name: '@deepseek-ai/dsh-pwsh-sandbox', disabled: false })

  const rootInsert = model.find(entry => !entry.id && Array.isArray(entry.insert))
  assert.ok(rootInsert, 'root insert block is required')
  assert.equal(rootInsert.insert.some(entry => entry.id === 'meteo-bash-executor'), false)

  const anchor = rootInsert.insert.find(entry => entry.id === KIT_MANIFEST.clientAnchor.patchId)
  assert.deepEqual(anchor, {
    id: KIT_MANIFEST.clientAnchor.patchId,
    name: KIT_MANIFEST.packageName,
    group: true,
    config: [],
  })

  for (const retired of RETIRED_IDS) {
    assert.equal(allRows.some(row => row.id === retired), false, `retired row id still present: ${retired}`)
  }
  for (const pkg of REMOVED_PACKAGES) {
    assert.equal(rendered.includes(pkg), false, `removed package referenced: ${pkg}`)
  }
  assert.equal(rendered.includes('workflowEngine'), false)
  assert.equal(rendered.includes('persona-section'), false)
  assert.equal(model.some(entry => entry.id === 'preset-chat'), false)

  const expectedOrders = {
    standard: 1,
    ptc: 3,
    minimal: 4,
    cordis: 5,
  }
  const presets = model.filter(entry => entry.name === '@deepseek-ai/dsh-agent-preset')
  assert.deepEqual(
    Object.fromEntries(presets.map(entry => [entry.config.id, entry.config.order])),
    expectedOrders,
  )

  let anchorDefs = 0
  let anchorAliases = 0

  for (const preset of presets) {
    const id = preset.config.id
    const plugins = preset.config.plugins
    const hasNativeRoot = plugins.some(row => row.id === 'meteo-native-registry' && row.name === 'dsh-meteo-plugin-kit/native/registry')
    assert.equal(hasNativeRoot, id === 'standard' || id === 'cordis', `${id}: unexpected native registry placement`)
    assert.equal(plugins.some(row => row.name === '@deepseek-ai/dsh-tool-registry-native'), false)

    if (id === 'minimal') {
      assert.equal(plugins.some(row => row.id === 'planning'), false)
      const persistent = plugins.find(row => row.id === 'persistent-shell')
      assert.deepEqual(persistent.isolate, { terminals: true })
      assert.ok(persistent.config.some(row => row.id === 'meteo-bash-terminal' && row.name === 'dsh-meteo-plugin-kit/bash/terminal'))
      assert.ok(persistent.config.some(row => row.id === 'terminal-pwsh' && row.config.shellDialect === 'pwsh'))
      assert.ok(persistent.config.some(row => row.id === 'persistent-pwsh' && row.config.backendType === 'coreutils-pwsh'))
      continue
    }

    const pwshGroup = plugins.find(row => row.id === 'pwsh-shell')
    const bashGroup = plugins.find(row => row.id === 'meteo-bash-shell')
    assert.deepEqual(pwshGroup.isolate, { shell: true })
    assert.deepEqual(bashGroup.isolate, { shell: true })
    assert.ok(bashGroup.config.some(row => row.id === 'meteo-bash-executor' && row.name === 'dsh-meteo-plugin-kit/bash/executor'))
    assert.ok(bashGroup.config.some(row => row.id === 'tool-bash' && row.name === '@deepseek-ai/dsh-tool-bash'))
    assert.ok(pwshGroup.config.some(row => row.id === 'preset-pwsh-sandbox'))
    assert.ok(pwshGroup.config.some(row => row.id === 'preset-tool-pwsh'))

    const files = plugins.filter(row => row.id === 'tool-fs')
    assert.deepEqual(files, [{ id: 'tool-fs', name: id === 'ptc' ? 'dsh-meteo-plugin-kit/ptc/fs' : '@deepseek-ai/dsh-tool-fs' }])
    const search = plugins.find(row => row.id === 'tool-fs-search')
    assert.equal(search.name, id === 'ptc' ? 'dsh-meteo-plugin-kit/ptc/search' : '@deepseek-ai/dsh-tool-fs-search')
    assert.equal(search.config.sampleOverCapGlobResults, false)

    const ptcRegistry = plugins.find(row => row.id === 'tool-registry-ptc')
    if (id === 'ptc') {
      assert.equal(ptcRegistry?.name, 'dsh-meteo-plugin-kit/ptc/registry')
    } else {
      assert.equal(ptcRegistry, undefined)
    }

    const planning = plugins.find(row => row.id === 'planning')
    assert.deepEqual(planning.isolate, { planMode: true })
    assert.deepEqual(planning.config.map(row => row.id), ['plan-mode', 'meteo-plan'])
    assert.equal(planning.config[0].name, '@deepseek-ai/dsh-plan-mode')
    assert.equal(planning.config[1].name, 'dsh-meteo-plugin-kit/plan')
    assert.equal(planning.config[1].config.mode, 'enhanced')

    const section = planning.config[0].config.section
    if (section.__yamlKind === 'anchor' && section.name === PLAN_MODE_ANCHOR) anchorDefs++
    if (section.__yamlKind === 'alias' && section.name === PLAN_MODE_ANCHOR) anchorAliases++

    const pluginManager = plugins.find(row => row.id === 'tool-plugin-manager')
    assert.equal(pluginManager.disabled?.__yamlKind, 'js')
    assert.match(pluginManager.disabled.code, /profileContext/)
  }

  assert.equal(anchorDefs, 1, 'plan-mode anchor must be defined once')
  assert.equal(anchorAliases, 2, 'plan-mode anchor must be reused by remaining executable presets')
})
