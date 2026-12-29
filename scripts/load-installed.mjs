import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

if (!process.env.DSH_PROFILE_DIR) {
  throw new Error('DSH_PROFILE_DIR is required to load installed package exports')
}

const packageRoot = path.join(process.env.DSH_PROFILE_DIR, 'node_modules', 'dsh-meteo-plugin-kit')
const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'))

const summary = {}
for (const [subpath, target] of Object.entries(pkg.exports)) {
  if (target.includes('*') || !target.endsWith('.js') || subpath === './client') continue
  const moduleUrl = pathToFileURL(path.join(packageRoot, target))
  try {
    const mod = await import(moduleUrl)
    summary[subpath] = {
      name: mod.name ?? null,
      inject: mod.inject ?? null,
      hasConfig: mod.Config !== undefined,
      hasApply: typeof mod.apply === 'function' || typeof mod.default === 'function',
    }
  } catch (error) {
    console.error(`Failed to load ${subpath} (${target}):`, error)
    process.exitCode = 1
  }
}

console.log(JSON.stringify(summary, null, 2))
