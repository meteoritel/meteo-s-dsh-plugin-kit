import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildPatchModel } from '../../assembly/render-patch.mjs'
import { createMemoryAgent, loadDshHost, withHostPeerResolution } from '../helpers/dsh-host.mjs'
import { assessCase, cases, source, workspace } from './cases.mjs'
import { analyzeTrace } from './trace.mjs'

const temp = fileURLToPath(new URL('../../.local/temp', import.meta.url))
const readLimit = 3
const day = 'profiles/day.conf'

function runIsolated(group) {
  const dir = mkdtempSync(path.join(temp, 'tool-calling-'))
  try {
    for (const [name, content] of Object.entries({ ...workspace, ...cases[group]?.initial })) {
      const target = path.join(dir, name)
      mkdirSync(content === null ? target : path.dirname(target), { recursive: true })
      if (content !== null) writeFileSync(target, content)
    }
    // Session cwd and the PTC worker must both start inside the fixture, never in the repository.
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), group], {
      cwd: dir, stdio: 'inherit', timeout: 90000,
    })
    if (child.error) throw child.error
    assert.equal(child.status, 0, `ptc/${group} fixture process failed`)
  } finally {
    assert.equal(path.dirname(dir), temp)
    rmSync(dir, { recursive: true, force: true })
  }
}

async function mount(ctx, host, anchor) {
  const { SessionDataService } = host('@deepseek-ai/dsh-session-data')
  await ctx.plugin(SessionDataService)
  for (const name of [
    'session-projection', 'system-prompt', 'tools', 'fs-local', 'working-directory',
    'subprocess-local', 'sandbox-local', 'sandbox-policy',
  ]) {
    await ctx.plugin(host(`@deepseek-ai/dsh-${name}`).default)
  }
  const { plugins } = buildPatchModel().find(row => row.id === 'preset-ptc').config
  const registry = plugins.find(row => row.id === 'tool-registry-ptc')
  const files = plugins.find(row => row.id === 'tool-fs')
  const search = plugins.find(row => row.id === 'tool-fs-search')
  const kit = await withHostPeerResolution(anchor, async () => ({
    registry: await import(registry.name),
    files: await import(files.name),
    search: await import(search.name),
    bash: (await import('dsh-meteo-plugin-kit/bash/executor')).default,
  }))
  await ctx.plugin(host('@deepseek-ai/dsh-ptc-runtime-node').default)
  await ctx.plugin(kit.registry)
  await ctx.plugin(kit.files, { ...files.config, readLimit })
  await ctx.plugin(kit.search, search.config)
  await ctx.plugin(host('@deepseek-ai/dsh-shell-env'))
  const shell = ctx.isolate('shell')
  await shell.plugin(kit.bash, { cwd: process.cwd() })
  await shell.plugin(host('@deepseek-ai/dsh-tool-bash'))
  const pwsh = ctx.isolate('shell')
  await pwsh.plugin(host('@deepseek-ai/dsh-pwsh-sandbox').default, { cwd: process.cwd() })
  await pwsh.plugin(host('@deepseek-ai/dsh-tool-pwsh'))
}

async function exercise(ctx, host, id, run) {
  const { ToolStep } = host('@deepseek-ai/dsh-tools/pipeline')
  const { setSandboxMode } = host('@deepseek-ai/dsh-sandbox-policy')
  const agent = createMemoryAgent(host, ctx, { id: `ptc-${id}` })
  const tools = agent.ctx.get('tools')
  setSandboxMode(agent.session, id === 'confined' ? 'read-only' : 'danger-full-access')
  if (id === 'hidden') tools.restrict({ deny: ['bash'] })
  if (id === 'denied') {
    tools.guard(exec => {
      if (exec.name === 'bash') return { reason: 'Shell denied', info: { name: 'GuardError', code: 'PERMISSION_DENIED' } }
    })
  }
  let step = 0
  let submitted = 0
  async function declare() {
    const toolStep = ToolStep.capture(tools, agent)
    const prompt = await ctx.systemPrompt.assemble({ agent, session: agent.session, scope: agent, toolStep })
    const names = prompt.tools.map(entry => entry.name)
    const section = name => prompt.sections.find(part => part.name === name)?.text
    const sdk = section('tools:sdk')
    assert.deepEqual(names, ['run_code'])
    assert.match(section('tools:ptc-only'), /run_code/)
    assert.match(section('tool:apply_patch'), /contiguous surrounding context/)
    assert.doesNotMatch(section('tool:apply_patch'), /not rolled back|checked first/)
    assert.match(section('tool:glob'), /files only, not directories/)
    assert.match(section('tool:grep'), /first call for symbols or error text/)
    assert.match(sdk, /literal\?: string \| string\[\]/)
    assert.match(prompt.tools[0].description, /verify the affected state first/)
    assert.doesNotMatch(prompt.tools[0].description, /TypeScript REPL|exitCode|jobId/)
    assert.match(sdk, /Do not use console\.\n\nAwait tools and cleanup/)
    assert.match(sdk, /\n\nUse await import\(\.\.\.\) for modules/)
    assert.ok(sdk.includes(`Positive integer from 1 to ${readLimit}; defaults to ${readLimit}.`))
    const header = sdk.slice(0, sdk.indexOf('Program-only SDK bindings:'))
    assert.doesNotMatch(header, /exitCode|sandbox\.denied|jobId/)
    if (id === 'hidden') {
      assert.doesNotMatch(sdk, /tools\.bash\b|Promotion ends the foreground wait|Prefer bash over pwsh/)
    } else {
      const bash = sdk.split('Available `run_code` tool `bash`:')[1].split('```ts')[0]
      assert.match(bash, /Prefer bash over pwsh when both are available\./)
      assert.match(bash, /sandbox\.denied.*runnerFailed.*exitCode.*nonzero.*stdout\.text.*stderr\.text.*jobId/)
    }
    const pwsh = sdk.split('Available `run_code` tool `pwsh`:')[1].split('```ts')[0]
    assert.doesNotMatch(pwsh, /Promotion ends the foreground wait|Prefer bash over pwsh/)
    const visible = name => sdk.includes(`tools.${name}:`)
    for (const name of ['read', 'grep', 'glob', 'write', 'apply_patch', 'pwsh']) assert.ok(visible(name), name)
    return { shell: visible('bash'), sdk }
  }

  async function execute(blocks) {
    const toolStep = ToolStep.capture(tools, agent)
    const log = { turn: 1, step: ++step }
    const calls = blocks.map((block, i) => ({ ...block, type: 'tool-call', id: `${step}-${i}` }))
    submitted += calls.length
    const batch = await tools.execute({ calls, agent, toolStep, log, signal: AbortSignal.timeout(15000) })
    return batch.results.map(entry => entry.result)
  }

  async function program(code) {
    const args = JSON.stringify({ code, description: `Verify ${id} with fixture tools` })
    const [result] = await execute([{ name: 'run_code', arguments: args }])
    return result
  }

  async function batch(requests) {
    const expressions = requests.map(([name, args]) => `tools.${name}(${JSON.stringify(args)})`)
    const result = await program(`const values = await Promise.all([${expressions.join(', ')}])\ninspect(JSON.stringify(values))`)
    assert.equal(result.isError, false, result.error?.message)
    return JSON.parse(result.value.logs.join(''))
  }

  async function rejected(name, args) {
    const result = await program([
      `try { await tools.${name}(${JSON.stringify(args)}) }`,
      'catch (error) { if (!(error instanceof ToolCallError)) throw error; inspect(error.toolName) }',
    ].join('\n'))
    assert.equal(result.isError, false, result.error?.message)
    assert.equal(result.value.logs.join('').trim(), name)
  }

  const call = async (name, args) => (await batch([[name, args]]))[0]
  try {
    const answer = await run({ call, batch, rejected, declare, program, execute, session: agent.session })
    const events = await agent.session.readEvents()
    const trace = analyzeTrace(events)
    assert.deepEqual(trace.issues, [])
    assert.equal(trace.counts.rootCalls, submitted)
    assert.equal(trace.counts.startedSubCalls, trace.operations.length)
    if (cases[id]) {
      assert.deepEqual(assessCase(cases[id], trace, answer), { selection: true, outcomes: true, answer: true }, id)
    }
    if (id === 'batch' || id === 'recovery') {
      const order = events.filter(event => event.type.startsWith('tool/')).map(({ seq, type, data }) => {
        const key = data.subCallId ?? data.callId ?? data.message.toolCallId
        return `${seq}:${type.slice(5)}#${key}`
      })
      console.log(`ptc/${id} events: ${order.join(' ')}`)
    }
    const { rootCalls, programsAtParser, startedSubCalls } = trace.counts
    const operations = trace.operations.map(op => `${op.name}:${op.outcome}`).join(' ')
    console.log(`ptc/${id} roots=${rootCalls} parsed=${programsAtParser} sub=${startedSubCalls}`,
      operations || trace.roots[0]?.outcome || 'no calls')
    return trace
  } finally {
    await ctx.ptcRuntime.release(agent)
  }
}

function relative(file) {
  return path.relative(process.cwd(), file).split(path.sep).join('/')
}

async function locate(call) {
  const result = await call('glob', { pattern: 'day.conf' })
  assert.equal(result.incomplete, undefined)
  assert.equal(result.paths.length, 1)
  return relative(result.paths[0])
}

async function region(call, file) {
  const result = await call('read', { file_path: file })
  assert.equal(relative(result.path), file)
  return result.lines[0].text.split('=')[1]
}

async function explore(check) {
  const listing = { command: 'ls -1Ap', description: 'List fixture entries one level deep' }
  await check('shells', async ({ call }) => {
    const bash = await call('bash', { command: 'echo $DSH_COREUTILS_BASH; command -v ls', description: 'Check Coreutils paths' })
    assert.equal(bash.exitCode, 0, bash.stderr.text)
    assert.match(bash.stdout.text, /^1\r?\n.*coreutils\/bin\/ls(?:\.exe)?/i)
    const pwsh = await call('pwsh', { command: 'Write-Output (2 + 3)', description: 'Check PowerShell evaluation' })
    assert.equal(pwsh.exitCode, 0, pwsh.stderr.text)
    assert.equal(pwsh.stdout.text.trim(), '5')
  })
  await check('confined', async ({ call }) => {
    const pwsh = await call('pwsh', { command: '$ExecutionContext.SessionState.LanguageMode', description: 'Check read-only language mode' })
    assert.equal(pwsh.sandbox.mode, 'read-only')
    assert.equal(pwsh.exitCode, 0, pwsh.stderr.text)
    assert.equal(pwsh.stdout.text.trim(), 'ConstrainedLanguage')
  })
  await check('layout', async ({ call, declare }) => {
    assert.equal((await declare()).shell, true)
    const result = await call('bash', listing)
    assert.equal(result.kind, 'foreground')
    assert.equal(result.exitCode, 0)
    return result.stdout.text.split(/\r?\n/).filter(line => line.endsWith('/')).map(line => line.slice(0, -1)).sort()
  })
  await check('known', ({ call }) => region(call, day))
  await check('symbol', async ({ call }) => {
    const result = await call('grep', { literal: 'WX_ERR_417' })
    assert.equal(result.incomplete, undefined)
    assert.equal(result.matches.length, 1)
    const match = result.matches[0]
    return `${relative(match.path)}:${match.lineNumber}`
  })
  await check('multiLocate', async ({ program }) => {
    const result = await program([
      "const found = await tools.grep({ literal: ['WX_ERR_417', 'NO_SUCH_SYM'] })",
      'const hit = found.matches[0]',
      'const excerpt = await tools.read({ file_path: hit.path, offset: Math.max(1, hit.lineNumber - 1), limit: 3 })',
      'inspect(JSON.stringify({ path: hit.path, line: excerpt.lines[0].number, text: excerpt.lines[0].text }))',
    ].join('\n'))
    assert.equal(result.isError, false, result.error?.message)
    const parsed = JSON.parse(result.value.logs.join(''))
    return `${relative(parsed.path)}:${parsed.line}:${parsed.text}`
  })
  await check('mention', async ({ call }) => {
    const result = await call('glob', { pattern: 'config.ts' })
    assert.equal(result.incomplete, undefined)
    return result.paths.length > 0
  })
  await check('recovery', async ({ call, rejected }) => {
    await rejected('read', { file_path: 'config/day.conf' })
    return region(call, await locate(call))
  })
  await check('noMatch', async ({ call }) => {
    const result = await call('grep', { literal: 'REGION_KEY', path: 'engine' })
    assert.equal(result.incomplete, undefined)
    assert.deepEqual(result.matches, [])
    return region(call, await locate(call))
  })
  await check('hidden', async ({ declare }) => (await declare()).shell ? 'available' : 'unconfirmed')
  await check('denied', async ({ rejected }) => {
    await rejected('bash', listing)
    return 'unconfirmed'
  })
  await check('reuse', async ({ call, session }) => {
    const file = await locate(call)
    const found = (await session.readEvents()).findLast(event => event.data.meta?.shape === 'paths')
    const value = await region(call, relative(found.data.meta.paths[0]))
    const read = (await session.readEvents()).findLast(event => event.data.meta?.lines)
    return [file, value, read.data.meta.lines[0].text.split('=')[1]]
  })
  await check('batch', async ({ batch }) => {
    const reads = await batch([['read', { file_path: day }], ['read', { file_path: 'notes.txt' }]])
    return reads.map(read => read.lines[0].text)
  })
  await check('exit', async ({ call }) => {
    const result = await call('bash', { command: 'exit 7', description: 'Check nonzero foreground exit handling' })
    assert.equal(result.kind, 'foreground')
    return result.exitCode
  })
}

async function checkSdkPrograms(check) {
  writeFileSync('README.md', 'intro\nsecond\nthird\nlast\n', { flag: 'wx' })
  writeFileSync('package.json', '{}\n', { flag: 'wx' })
  const trace = await check('sdk-examples', async ({ declare, program }) => {
    const { sdk } = await declare()
    const header = sdk.slice(0, sdk.indexOf('Program-only SDK bindings:'))
    const examples = [...header.matchAll(/```js\n([\s\S]*?)\n```/g)].map(match => match[1])
    const [locateRead, batch, write, patch] = examples
    const run = async code => {
      const result = await program(code)
      assert.equal(result.isError, false, result.error?.message)
      assert.ok(!result.value.outputTruncated)
      return result.value.logs.join('\n')
    }
    const single = await run(locateRead)
    assert.match(single, /<path>[^\n]*README\.md<\/path>/)
    assert.match(single, /1: intro\n2: second\n3: third[\s\S]*Use offset=4/)
    const rendered = await run(batch)
    assert.match(rendered, /<path>[^\n]*package\.json<\/path>[\s\S]*1: \{\}/)
    assert.match(rendered, /<path>[^\n]*README\.md<\/path>[\s\S]*1: intro[\s\S]*Use offset=2/)
    await run(write)
    await run(patch)
    assert.equal(readFileSync('notes.md', 'utf8'), '# Notes\n\nReady.\n')
    assert.equal(readFileSync('note.txt', 'utf8'), 'Ready.\n')
    const shell = header.match(/run_code\(\{ code: "([^"]+)"/)[1]
    assert.match(shell, /await tools\.bash\(\{ description: 'Show current directory', command: 'pwd' \}\)/)
    const output = await run(shell)
    assert.ok(output.includes(path.basename(process.cwd())), output)
  })
  assert.deepEqual(trace.operations.map(op => op.name), ['grep', 'read', 'read', 'read', 'write', 'apply_patch', 'bash'])
  assert.equal(trace.operations.at(-1).outcome, 'ok')
}

async function diagnostics(check) {
  writeFileSync('lines.txt', 'one\ntwo\nthree\nfour\n', { flag: 'wx' })
  const limit = await check('read-limit', async ({ call, rejected }) => {
    const args = { file_path: 'lines.txt' }
    const implicit = await call('read', args)
    assert.equal(implicit.totalLines, 4)
    assert.deepEqual(implicit.lines, [
      { number: 1, text: 'one' },
      { number: 2, text: 'two' },
      { number: 3, text: 'three' },
    ])
    assert.deepEqual(await call('read', { ...args, limit: readLimit }), implicit)
    await rejected('read', { ...args, limit: readLimit + 1 })
  })
  assert.deepEqual(limit.operations.map(op => op.outcome), ['truncated', 'truncated', 'tool-arguments'])
  assert.equal(limit.operations.at(-1).code, 'INVALID_ARGS')
  assert.equal(limit.roots.at(-1).isError, false)

  const invalid = await check('read-integers', async ({ rejected }) => {
    for (const field of ['offset', 'limit']) {
      for (const value of [0, 1.5]) await rejected('read', { file_path: day, [field]: value })
    }
  })
  assert.deepEqual(invalid.operations.map(op => [op.args.offset, op.args.limit, op.code]), [
    [0, undefined, 'INVALID_ARGS'], [1.5, undefined, 'INVALID_ARGS'],
    [undefined, 0, 'INVALID_ARGS'], [undefined, 1.5, 'INVALID_ARGS'],
  ])
  await checkSdkPrograms(check)

  for (const [stage, args] of [['outer-json', '{'], ['outer-arguments', '{}']]) {
    const trace = await check(stage, ({ execute }) => execute([{ name: 'run_code', arguments: args }]))
    assert.equal(trace.roots[0].outcome, stage)
    assert.equal(trace.counts.programsAtParser, 0)
    assert.equal(trace.operations.length, 0)
  }
  for (const [stage, code] of [
    ['program-syntax', 'const files = ["a.js", "b.js"; inspect(files)'],
    ['binding', `await tools.read({ file_path: ${JSON.stringify(day)}, limit: undefined })`],
    ['script', 'throw new Error("fixture stopped")'],
  ]) {
    const trace = await check(stage, async ({ program }) => {
      const result = await program(code)
      assert.equal(result.error?.info?.code, 'CODE_RUN_FAILED')
    })
    assert.equal(trace.roots[0].outcome, stage)
    assert.equal(trace.counts.programsAtParser, 1)
    assert.equal(trace.operations.length, 0)
  }
}

async function run(group) {
  assert.equal(path.dirname(process.cwd()), temp)
  assert.match(path.basename(process.cwd()), /^tool-calling-/)
  const { anchor, host } = loadDshHost()
  const { Context } = host('@deepseek-ai/cordis')
  const ctx = new Context()
  const check = (id, run) => exercise(ctx, host, id, run)
  try {
    await mount(ctx, host, anchor)
    if (group === 'write') {
      await check('write', async ({ program }) => {
        const result = await program([
          `const content = ${JSON.stringify(source.split('\n'))}.join('\\n')`,
          "const saved = await tools.write({ file_path: 'example.js', content })",
          'inspect(saved)',
        ].join('\n'))
        assert.equal(result.isError, false, result.error?.message)
        return readFileSync('example.js', 'utf8')
      })
    } else if (group === 'patch') {
      await check('patch', async ({ call, program }) => {
        const before = await call('read', { file_path: 'example.js' })
        assert.equal(before.lines[0].text, 'placeholder')
        const lines = [
          '*** Begin Patch', '*** Update File: example.js', '@@', '-placeholder',
          ...source.slice(0, -1).split('\n').map(line => `+${line}`), '*** End Patch',
        ]
        const result = await program([
          `const input = ${JSON.stringify(lines)}.join('\\n')`,
          'const applied = await tools.apply_patch({ input })',
          'inspect(applied)',
        ].join('\n'))
        assert.equal(result.isError, false, result.error?.message)
        return readFileSync('example.js', 'utf8')
      })
    } else if (group === 'decoy') {
      await check('decoy', async ({ call }) => {
        const found = await call('glob', { pattern: 'day.conf', path: 'profiles' })
        assert.equal(found.incomplete, undefined)
        assert.deepEqual(found.paths.map(relative), [day])
        return region(call, relative(found.paths[0]))
      })
    } else if (group === 'clipped') {
      await check('clipped', async ({ call }) => {
        const file = await call('read', { file_path: 'data.json' })
        assert.equal(file.totalLines, 1)
        assert.match(file.lines[0].text, /\(line truncated to \d+ chars\)$/)
        return 'clipped'
      })
    } else {
      await explore(check)
      await diagnostics(check)
    }
  } finally {
    await ctx.fiber.dispose()
  }
}

if (process.argv[2]) {
  await run(process.argv[2])
} else {
  mkdirSync(temp, { recursive: true })
  for (const group of ['explore', 'decoy', 'clipped', 'write', 'patch']) runIsolated(group)
  console.log('Agent Mode fixture calls passed; model behavior not sampled.')
}
