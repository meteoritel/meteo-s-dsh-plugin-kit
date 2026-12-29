import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { bashCommandArgv, resolveCoreutilsRuntime, runtimeEnvironment } from '../../components/bash/resolve.js'

const runtime = resolveCoreutilsRuntime()
const script = String.raw`printf '%s\n' "$DSH_COREUTILS_BASH"; command -v ls; printf 'beta\nalpha\n' | sort; printf '%s\n' '中文'`
const [executable, ...args] = bashCommandArgv(runtime, script)
const result = spawnSync(executable, args, {
  env: runtimeEnvironment(runtime, process.env),
  encoding: 'utf8',
  windowsHide: true,
})
assert.equal(result.status, 0, result.error?.message ?? result.stderr)
const [marker, ls, ...output] = result.stdout.trimEnd().split(/\r?\n/)
assert.equal(marker, '1')
assert.match(ls, /coreutils[\/]bin[\/]ls(?:\.exe)?$/i)
assert.deepEqual(output, ['alpha', 'beta', '中文'])
console.log(JSON.stringify({ runtime, stdout: result.stdout }, null, 2))
