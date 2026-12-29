import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const testsRoot = path.join(root, 'tests')

function collectTests(dir) {
  const results = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectTests(full))
    } else if (entry.isFile() && entry.name.endsWith('.test.mjs')) {
      results.push(full)
    }
  }
  return results.sort()
}

const files = collectTests(testsRoot)
const unit = spawnSync(process.execPath, ['--test', ...files], {
  cwd: root,
  stdio: 'inherit',
})
if (unit.status !== 0) {
  process.exit(unit.status ?? 1)
}
