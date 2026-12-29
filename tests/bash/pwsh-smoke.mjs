import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { bashCommandArgv, resolveCoreutilsRuntime, runtimeEnvironment } from '../../components/bash/resolve.js'

const candidates = [
  'pwsh.exe',
  join(process.env.ProgramFiles ?? 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe'),
  join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WindowsApps', 'pwsh.exe')
]
const executable = candidates.find((candidate) => {
  const probe = spawnSync(candidate, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'], { encoding: 'utf8', windowsHide: true })
  return probe.error === undefined && probe.status === 0
})

if (executable === undefined) {
  console.log('pwsh.exe is unavailable; native PowerShell smoke test skipped')
  process.exit(0)
}

const runtime = resolveCoreutilsRuntime()
const env = runtimeEnvironment(runtime, { ...process.env, TEST_PWSH: executable })
const script = `"$TEST_PWSH" -NoLogo -NoProfile -NonInteractive -Command '$env:DSH_COREUTILS_BASH; (Get-Command ls.exe).Source'`
const [bash, ...args] = bashCommandArgv(runtime, script)
const result = spawnSync(bash, args, { env, encoding: 'utf8', windowsHide: true })
assert.equal(result.status, 0, result.error?.message ?? result.stderr)
assert.deepEqual(result.stdout.trim().split(/\r?\n/), ['1', join(runtime.coreutilsBinPath, 'ls.exe')])
console.log(JSON.stringify({ executable, stdout: result.stdout.trim() }, null, 2))
