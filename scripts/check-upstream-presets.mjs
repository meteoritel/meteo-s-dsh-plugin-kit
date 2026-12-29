import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createUpstreamPresets } from '../assembly/upstream-presets.mjs'

if (!process.env.DSH_INSTALL_DIR) {
  throw new Error('DSH_INSTALL_DIR is required (e.g. D:\\tool\\dsh\\dsh_desktop\\resources\\app.asar\\dsh)')
}

const anchor = pathToFileURL(path.join(process.env.DSH_INSTALL_DIR, 'package.json'))
const host = createRequire(anchor)
const { parseEntryYaml } = host('@deepseek-ai/cordis-plugin-include')

const webAppDir = path.dirname(host.resolve('@deepseek-ai/dsh-web-app/package.json'))
const localPresets = createUpstreamPresets()
const drifts = []

function flattenIds(list) {
  const result = []
  for (const item of list ?? []) {
    result.push({ id: item.id, name: item.name })
    if (item.group && Array.isArray(item.config)) {
      result.push(...flattenIds(item.config))
    }
  }
  return result
}

for (const preset of localPresets) {
  const presetId = preset.config.id
  const upstreamPath = path.join(webAppDir, 'presets', `${presetId}.patch.yml`)
  if (!fs.existsSync(upstreamPath)) {
    drifts.push(`${presetId}: upstream preset file not found at ${upstreamPath}`)
    continue
  }
  const parsed = parseEntryYaml(fs.readFileSync(upstreamPath, 'utf8'), upstreamPath)
  const upstreamEntry = parsed
    .flatMap(entry => entry.insert ?? [entry])
    .find(entry => entry.id === `preset-${presetId}`)
  if (!upstreamEntry) {
    drifts.push(`${presetId}: missing preset-${presetId} row in upstream patch`)
    continue
  }
  if (upstreamEntry.config?.order !== preset.config.order) {
    drifts.push(`${presetId}: order mismatch (upstream=${upstreamEntry.config?.order}, local=${preset.config.order})`)
  }
  const upstreamPlugins = flattenIds(upstreamEntry.config?.plugins)
  const localPlugins = flattenIds(preset.config.plugins)
  const upstreamMap = new Map(upstreamPlugins.map(item => [item.id, item.name]))
  const localMap = new Map(localPlugins.map(item => [item.id, item.name]))

  for (const [id, name] of upstreamMap) {
    if (presetId === 'minimal' && ['persistent-bash', 'terminal-bash', 'terminal-pwsh', 'persistent-pwsh'].includes(id)) continue
    if (!localMap.has(id)) {
      drifts.push(`${presetId}: upstream added plugin ${id} (${name})`)
    } else if (localMap.get(id) !== name) {
      drifts.push(`${presetId}: plugin ${id} changed name (upstream=${name}, local=${localMap.get(id)})`)
    }
  }
  for (const [id, name] of localMap) {
    if (!upstreamMap.has(id)) {
      drifts.push(`${presetId}: local baseline has extra plugin ${id} (${name})`)
    }
  }
}

if (drifts.length > 0) {
  console.error('Upstream preset baseline drift detected:')
  for (const line of drifts) console.error(`  - ${line}`)
  process.exitCode = 1
} else {
  console.log('Upstream preset baselines match installed DSH presets.')
}
