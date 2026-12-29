import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildPatchModel, renderPatchYaml } from '../assembly/render-patch.mjs'
import { KIT_MANIFEST } from '../kit.manifest.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outputPath = path.join(root, 'cordis.patch.yml')
const rendered = renderPatchYaml(buildPatchModel(KIT_MANIFEST))

if (process.argv.includes('--check')) {
  const current = fs.readFileSync(outputPath, 'utf8').replace(/\r\n?/g, '\n')
  if (current !== rendered) {
    console.error('cordis.patch.yml is out of date. Run `node scripts/build-patch.mjs` to regenerate it.')
    process.exitCode = 1
  }
} else {
  fs.writeFileSync(outputPath, rendered, 'utf8')
}
