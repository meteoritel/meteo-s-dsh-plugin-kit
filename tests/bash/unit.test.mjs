import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import test from 'node:test'
import { bashCommandArgv, environmentPath, resolveCoreutilsRuntime, runtimeEnvironment, terminalShellArgs } from '../../components/bash/resolve.js'

test('environmentPath accepts Windows Path casing', () => {
  assert.equal(environmentPath({ Path: 'C:\\Windows\\System32', other: 'value' }), 'C:\\Windows\\System32')
  assert.equal(environmentPath({ PATH: 'first', Path: 'second' }), 'first')
  assert.equal(environmentPath({}), '')
})

test('Bash prepends its tools, collapses PATH spellings and keeps the caller environment intact', () => {
  const runtime = { coreutilsBinPath: 'Coreutils', bashDirectory: 'Git' }
  const duplicate = process.platform === 'win32' ? 'coreutils' : 'Coreutils'
  const env = { Path: `System32${delimiter}${duplicate}`, pATH: 'ignored', DSH_TEST: '1' }
  const original = { ...env }
  assert.deepEqual(runtimeEnvironment(runtime, env), {
    PATH: ['Coreutils', 'Git', 'System32'].join(delimiter),
    DSH_TEST: '1',
    DSH_COREUTILS_BASH: '1',
    DSH_COREUTILS_BIN: 'Coreutils',
  })
  assert.deepEqual(env, original)
})

test('Bash inherits the process PATH only when the caller omits it', t => {
  const original = process.env.PATH
  t.after(() => {
    if (original === undefined) delete process.env.PATH
    else process.env.PATH = original
  })
  process.env.PATH = 'inherited'
  const runtime = { coreutilsBinPath: 'tools', bashDirectory: 'bash' }
  assert.equal(runtimeEnvironment(runtime).PATH, ['tools', 'bash', 'inherited'].join(delimiter))
  assert.equal(runtimeEnvironment(runtime, { PATH: '' }).PATH, `tools${delimiter}bash`)
})

test('one-shot commands stay a single argument and do not source startup files', () => {
  const command = 'printf "%s" "$HOME"; echo done'
  assert.deepEqual(bashCommandArgv({ bashPath: 'Git Bash' }, command), ['Git Bash', '--noprofile', '--norc', '-c', command])
})

test('terminalShellArgs keeps explicit arguments and supplies safe defaults', () => {
  assert.deepEqual(terminalShellArgs({ shellArgs: ['--login', '-i'] }), ['--login', '-i'])
  assert.deepEqual(terminalShellArgs({ shellArgs: ['--login', 1, null] }), ['--login'])
  assert.deepEqual(terminalShellArgs({}), ['--noprofile', '--norc', '-i'])
})

function createRuntime(t) {
  const temp = resolve('.local/temp')
  mkdirSync(temp, { recursive: true })
  const root = mkdtempSync(join(temp, 'bash-path-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bash = join(root, 'bash.exe')
  const home = join(root, 'Custom Tools')
  const bin = join(home, 'bin')
  const executable = join(home, 'coreutils.exe')
  mkdirSync(bin, { recursive: true })
  writeFileSync(bash, '')
  writeFileSync(executable, '')
  for (const name of ['ls.exe', 'cat.exe', 'grep.exe', 'find.exe']) writeFileSync(join(bin, name), '')

  return { root, bash, home, bin, executable }
}

test('explicit paths accept a quoted executable or its installation directory', t => {
  const { root, bash, home, bin, executable } = createRuntime(t)
  for (const coreutilsPath of [home, `"${executable}"`]) {
    const runtime = resolveCoreutilsRuntime({ bashPath: `'${bash}'`, coreutilsPath })
    assert.deepEqual(runtime, { bashPath: bash, bashDirectory: root, coreutilsBinPath: bin, coreutilsPath: executable })
  }
})

test('missing configured paths produce a diagnostic in the requested language', t => {
  const { bash, home, bin } = createRuntime(t)
  const missing = join(home, 'missing.exe')
  assert.throws(
    () => resolveCoreutilsRuntime({ bashPath: missing, coreutilsBinPath: bin }, { LANG: 'zh_CN.UTF-8' }),
    error => {
      assert.match(error.message, /配置的 bashPath 不存在或不可执行/)
      assert.doesNotMatch(error.message, /Coreutils 路径不完整/)
      return true
    },
  )
  assert.throws(
    () => resolveCoreutilsRuntime({ bashPath: bash, coreutilsBinPath: bin, coreutilsPath: missing }, { LANG: 'en' }),
    error => {
      assert.match(error.message, /coreutilsPath does not exist/)
      assert.doesNotMatch(error.message, /bashPath does not exist/)
      return true
    },
  )
})

test('an existing WSL launcher cannot serve as Bash, even with a valid tools directory', t => {
  const { root, bin } = createRuntime(t)
  const system = join(root, 'system32')
  mkdirSync(system)
  const bashPath = join(system, 'bash.exe')
  writeFileSync(bashPath, '')
  const config = { bashPath, coreutilsBinPath: bin }
  assert.throws(() => resolveCoreutilsRuntime(config, { SystemRoot: root, LANG: 'en' }), /Windows WSL launcher/)
})
