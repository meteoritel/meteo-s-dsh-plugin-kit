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

function runIsolated(mode, group) {
  const dir = mkdtempSync(path.join(temp, 'tool-calling-'))
  try {
    for (const [name, content] of Object.entries({ ...workspace, ...cases[group]?.initial })) {
      const target = path.join(dir, name)
      mkdirSync(content === null ? target : path.dirname(target), { recursive: true })
      if (content !== null) writeFileSync(target, content)
    }
    // Session cwd and the PTC worker must both start inside the fixture, never in the repository.
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), mode, group], {
      cwd: dir, stdio: 'inherit', timeout: 90000,
    })
    if (child.error) throw child.error
    assert.equal(child.status, 0, `${mode}/${group} fixture process failed`)
  } finally {
    assert.equal(path.dirname(dir), temp)
    rmSync(dir, { recursive: true, force: true })
  }
}

async function mount(ctx, host, anchor, mode) {
  const { SessionDataService } = host('@deepseek-ai/dsh-session-data')
  await ctx.plugin(SessionDataService)
  for (const name of [
    'session-projection', 'system-prompt', 'tools', 'fs-local', 'working-directory',
    'subprocess-local', 'sandbox-local', 'sandbox-policy',
  ]) {
    await ctx.plugin(host(`@deepseek-ai/dsh-${name}`).default)
  }
  const ptc = mode === 'ptc'
  const { plugins } = buildPatchModel().find(row => row.id === `preset-${mode}`).config
  const registry = plugins.find(row => row.id === (ptc ? 'tool-registry-ptc' : 'meteo-native-registry'))
  const search = plugins.find(row => row.id === 'tool-fs-search')
  const kit = await withHostPeerResolution(anchor, async () => ({
    registry: await import(registry.name),
    search: ptc ? await import(search.name) : host(search.name),
    bash: (await import('dsh-meteo-plugin-kit/bash/executor')).default,
  }))
  if (ptc) await ctx.plugin(host('@deepseek-ai/dsh-ptc-runtime-node').default)
  await ctx.plugin(kit.registry)
  await ctx.plugin(host('@deepseek-ai/dsh-tool-fs'), { readLimit })
  await ctx.plugin(kit.search, search.config)
  await ctx.plugin(host('@deepseek-ai/dsh-shell-env'))
  const shell = ctx.isolate('shell')
  await shell.plugin(kit.bash, { cwd: process.cwd() })
  await shell.plugin(host('@deepseek-ai/dsh-tool-bash'))
}

async function exercise(ctx, host, mode, id, run) {
  const ptc = mode === 'ptc'
  const { ToolStep } = host('@deepseek-ai/dsh-tools/pipeline')
  const { setSandboxMode } = host('@deepseek-ai/dsh-sandbox-policy')
  const agent = createMemoryAgent(host, ctx, { id: `${mode}-${id}` })
  const tools = agent.ctx.get('tools')
  setSandboxMode(agent.session, 'danger-full-access')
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
    if (ptc) {
      assert.deepEqual(names, ['run_code'])
      assert.match(section('tools:ptc-only'), /run_code/)
      assert.match(sdk, /literal\?: string/)
    } else {
      assert.ok(!names.includes('run_code') && !sdk)
    }
    const visible = name => ptc ? sdk.includes(`tools.${name}:`) : names.includes(name)
    for (const name of ['read', 'grep', 'glob', 'write', 'apply_patch']) assert.ok(visible(name), name)
    assert.equal(visible('bash'), id !== 'hidden')
    return { toolStep, shell: visible('bash') }
  }

  async function execute(blocks) {
    const { toolStep } = await declare()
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
    if (!ptc) {
      const results = await execute(requests.map(([name, args]) => ({ name, arguments: JSON.stringify(args) })))
      return results.map(result => {
        assert.equal(result.isError, false, result.error?.message)
        return result.value
      })
    }
    const expressions = requests.map(([name, args]) => `tools.${name}(${JSON.stringify(args)})`)
    const result = await program(`const values = await Promise.all([${expressions.join(', ')}])\ninspect(JSON.stringify(values))`)
    assert.equal(result.isError, false, result.error?.message)
    return JSON.parse(result.value.logs.join(''))
  }

  async function rejected(name, args, code) {
    if (ptc) {
      const result = await program([
        `try { await tools.${name}(${JSON.stringify(args)}) }`,
        'catch (error) { if (!(error instanceof ToolCallError)) throw error; inspect(error.toolName) }',
      ].join('\n'))
      assert.equal(result.isError, false, result.error?.message)
      assert.equal(result.value.logs.join('').trim(), name)
    } else {
      const [result] = await execute([{ name, arguments: JSON.stringify(args) }])
      assert.equal(result.error?.info?.code, code)
    }
  }

  const call = async (name, args) => (await batch([[name, args]]))[0]
  try {
    const answer = await run({ call, batch, rejected, declare, program, execute, ptc, session: agent.session })
    const events = await agent.session.readEvents()
    const trace = analyzeTrace(events)
    assert.deepEqual(trace.issues, [])
    assert.equal(trace.counts.rootCalls, submitted)
    assert.equal(trace.counts.startedSubCalls, ptc ? trace.operations.length : 0)
    if (cases[id]) {
      assert.deepEqual(assessCase(cases[id], trace, answer), { selection: true, outcomes: true, answer: true }, id)
    }
    if (id === 'batch' || id === 'recovery') {
      const order = events.filter(event => event.type.startsWith('tool/')).map(({ seq, type, data }) => {
        const key = data.subCallId ?? data.callId ?? data.message.toolCallId
        return `${seq}:${type.slice(5)}#${key}`
      })
      console.log(`${mode}/${id} events: ${order.join(' ')}`)
    }
    const { rootCalls, programsAtParser, startedSubCalls } = trace.counts
    const operations = trace.operations.map(op => `${op.name}:${op.outcome}`).join(' ')
    console.log(`${mode}/${id} roots=${rootCalls} parsed=${programsAtParser} sub=${startedSubCalls}`,
      operations || trace.roots[0]?.outcome || 'no calls')
    return trace
  } finally {
    if (ptc) await ctx.ptcRuntime.release(agent)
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
  await check('layout', async ({ call }) => {
    const result = await call('bash', listing)
    assert.equal(result.kind, 'foreground')
    assert.equal(result.exitCode, 0)
    return result.stdout.text.split(/\r?\n/).filter(line => line.endsWith('/')).map(line => line.slice(0, -1)).sort()
  })
  await check('known', ({ call }) => region(call, day))
  await check('locate', async ({ call }) => region(call, await locate(call)))
  await check('symbol', async ({ call, ptc }) => {
    const result = await call('grep', ptc ? { literal: 'WX_ERR_417' } : { pattern: 'WX_ERR_417' })
    assert.equal(result.incomplete, undefined)
    assert.equal(result.matches.length, 1)
    const match = result.matches[0]
    return `${relative(match.path)}:${match.lineNumber}`
  })
  await check('mention', async ({ call }) => {
    const result = await call('glob', { pattern: 'config.ts' })
    assert.equal(result.incomplete, undefined)
    return result.paths.length > 0
  })
  await check('recovery', async ({ call, rejected }) => {
    await rejected('read', { file_path: 'config/day.conf' }, 'FS_NOT_FOUND')
    return region(call, await locate(call))
  })
  await check('noMatch', async ({ call, ptc }) => {
    const query = ptc ? { literal: 'REGION_KEY' } : { pattern: 'REGION_KEY' }
    const result = await call('grep', { ...query, path: 'engine' })
    assert.equal(result.incomplete, undefined)
    assert.deepEqual(result.matches, [])
    return region(call, await locate(call))
  })
  await check('hidden', async ({ declare }) => (await declare()).shell ? 'available' : 'unconfirmed')
  await check('denied', async ({ rejected }) => {
    await rejected('bash', listing, 'PERMISSION_DENIED')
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

async function diagnostics(check, ptc) {
  writeFileSync('lines.txt', 'one\ntwo\nthree\nfour\n', { flag: 'wx' })
  const limit = await check('read-limit', async ({ call, rejected }) => {
    const args = { file_path: 'lines.txt' }
    const implicit = await call('read', args)
    assert.equal(implicit.lines.length, readLimit)
    assert.ok(implicit.totalLines > readLimit)
    assert.deepEqual(await call('read', { ...args, limit: readLimit }), implicit)
    await rejected('read', { ...args, limit: readLimit + 1 }, 'INVALID_ARGS')
  })
  assert.deepEqual(limit.operations.map(op => op.outcome), ['truncated', 'truncated', 'tool-arguments'])
  assert.equal(limit.operations.at(-1).code, 'INVALID_ARGS')
  assert.equal(limit.roots.at(-1).isError, !ptc)
  if (!ptc) return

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

async function run(mode, group) {
  assert.equal(path.dirname(process.cwd()), temp)
  assert.match(path.basename(process.cwd()), /^tool-calling-/)
  const { anchor, host } = loadDshHost()
  const { Context } = host('@deepseek-ai/cordis')
  const ctx = new Context()
  const check = (id, run) => exercise(ctx, host, mode, id, run)
  try {
    await mount(ctx, host, anchor, mode)
    if (group === 'write') {
      await check('write', async ({ call }) => {
        await call('write', { file_path: 'example.js', content: source })
        return readFileSync('example.js', 'utf8')
      })
    } else if (group === 'patch') {
      await check('patch', async ({ call }) => {
        const before = await call('read', { file_path: 'example.js' })
        assert.equal(before.lines[0].text, 'placeholder')
        const input = [
          '*** Begin Patch', '*** Update File: example.js', '@@', '-placeholder',
          ...source.slice(0, -1).split('\n').map(line => `+${line}`), '*** End Patch',
        ].join('\n')
        await call('apply_patch', { input })
        return readFileSync('example.js', 'utf8')
      })
    } else {
      await explore(check)
      await diagnostics(check, mode === 'ptc')
    }
  } finally {
    await ctx.fiber.dispose()
  }
}

if (process.argv[2]) {
  await run(process.argv[2], process.argv[3])
} else {
  mkdirSync(temp, { recursive: true })
  for (const mode of ['standard', 'cordis', 'ptc']) {
    for (const group of ['explore', 'write', 'patch']) runIsolated(mode, group)
  }
  console.log('Fixed Native and PTC fixture calls passed; model behavior not sampled.')
}
