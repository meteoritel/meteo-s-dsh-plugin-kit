import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

if (!process.env.DSH_INSTALL_DIR) {
  throw new Error('DSH_INSTALL_DIR is required to run DSH host smoke suites')
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const runtime = process.env.DSH_NODE_EXECUTABLE || process.execPath
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }

const suites = process.argv.includes('--upstream') ? ['scripts/check-upstream-presets.mjs'] : [
  'tests/assembly/patch-host-smoke.mjs',
  'tests/ptc/runtime-smoke.mjs',
  'tests/tool-calling/runtime-smoke.mjs',
  'tests/plan/runtime-smoke.mjs',
]

for (const suite of suites) {
  console.log(`\n==> ${suite}`)
  const result = spawnSync(runtime, [path.join(root, suite)], {
    cwd: root,
    env,
    stdio: 'inherit',
  })
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}
