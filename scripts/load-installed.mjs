import path from 'node:path'
import { pathToFileURL } from 'node:url'

if (!process.env.DSH_PROFILE_DIR) throw new Error('DSH_PROFILE_DIR is required to load the installed executor')

const moduleUrl = pathToFileURL(path.join(process.env.DSH_PROFILE_DIR, 'node_modules', 'dsh-meteo-plugin-kit', 'components', 'bash', 'executor.js'))
try {
  const module = await import(moduleUrl)
  console.log(JSON.stringify({ name: module.name, inject: module.inject, hasConfig: module.Config !== undefined }, null, 2))
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
