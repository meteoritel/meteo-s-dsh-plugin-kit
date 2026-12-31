import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createMemoryAgent, loadDshHost, withHostPeerResolution } from '../helpers/dsh-host.mjs'

const { anchor, host } = loadDshHost()
const { Context } = host('@deepseek-ai/cordis')
const { SessionDataService } = host('@deepseek-ai/dsh-session-data')
const { setSandboxMode } = host('@deepseek-ai/dsh-sandbox-policy')
const { scopeTarget } = host('@deepseek-ai/dsh-scope')
const { ToolStep } = host('@deepseek-ai/dsh-tools/pipeline')
const ptc = host('@deepseek-ai/dsh-tool-registry-ptc')

const { filesPlugin, search, registry } = await withHostPeerResolution(anchor, async () => ({
  filesPlugin: await import('dsh-meteo-plugin-kit/ptc/fs'),
  search: await import('dsh-meteo-plugin-kit/ptc/search'),
  registry: await import('dsh-meteo-plugin-kit/ptc/registry'),
}))

const ctx = new Context()
const createAgent = (id, events = []) => createMemoryAgent(host, ctx, { id, events })

async function declaration(agent, toolStep = ToolStep.capture(agent.ctx.get('tools'), agent)) {
  const tools = ctx.get('tools')
  assert.ok(toolStep.declares(tools.get('run_code', agent)))
  const prompt = await ctx.get('systemPrompt').assemble({ agent, session: agent.session, scope: agent, toolStep })
  const sdk = prompt.sections.find(section => section.name === 'tools:sdk').text
  assert.match(sdk, /tools\.grep/)
  assert.match(prompt.sections.find(section => section.name === 'tools:ptc-only').text, /`run_code`/)
  assert.deepEqual(prompt.tools.map(tool => tool.name), ['run_code'])
  return { entry: prompt.tools[0], sdk, sections: new Map(prompt.sections.map(section => [section.name, section.text])) }
}

function declarations(sdk) {
  const start = sdk.indexOf('Program-only SDK bindings:')
  assert.notEqual(start, -1)
  return sdk.slice(start)
}

function checkExamples() {
  const string = { type: 'string' }
  const object = (properties, required = []) => ({ type: 'object', properties, required })
  const render = bindings => {
    const tools = bindings.map(binding => ({ description: 'Tool arguments must be lossless JSON.', output: string, ...binding }))
    const sdk = ptc.renderToolsSdk(tools)
    const projected = registry.projectSdkInstructions(sdk, tools, '')
    assert.equal(declarations(projected), declarations(sdk))
    return projected.slice(0, projected.indexOf('Program-only SDK bindings:'))
  }
  const bash = { command: string, description: string }
  for (const required of [['command'], ['description', 'command']]) {
    const sdk = render([{ name: 'bash', parameters: object(bash, required) }])
    assert.match(sdk, /const shell = await tools\.bash\(.*command: 'pwd' \}\); inspect\(shell\)/)
    assert.equal(sdk.includes("description: 'Show current directory'"), required.includes('description'))
    assert.doesNotMatch(sdk, /tools\.read|exitCode/)
  }
  const incompatible = render([
    { name: 'bash', parameters: object({ ...bash, command: { type: 'string', const: 'other' } }) },
    { name: 'grep', parameters: object({ literal: { oneOf: [{ type: 'string', const: 'other' }, { type: 'array', items: { type: 'integer' } }] } }) },
    { name: 'read', parameters: object({ file_path: { type: 'string', enum: ['other'] }, limit: { type: 'number' } }) },
    { name: 'write', parameters: object({ file_path: string, content: string, extra: string }, ['extra']) },
    { name: 'apply_patch', parameters: object({}) },
    { name: 'read_image', parameters: object({}) },
    { name: 'other-tool', parameters: object({}) },
  ])
  assert.doesNotMatch(incompatible, /tools\.(?:bash|grep|read|write|apply_patch)\(/)
  const single = render([{ name: 'read', parameters: object({ file_path: { type: 'string', enum: ['README.md'] } }) }])
  assert.match(single, /const file = await tools\.read/)
  assert.doesNotMatch(single, /const results =/)
  const sdk = ptc.renderToolsSdk([])
  for (const anchor of ['Writing code for run_code', 'lossless JSON', 'line-numbered content', 'Program-only SDK bindings:']) {
    const drift = sdk.replace(anchor, 'changed')
    assert.notEqual(drift, sdk)
    assert.equal(registry.projectSdkInstructions(drift, [], ''), drift)
    assert.equal(registry.projectSdkInstructions(drift, [], 'Provider rules.'), `Provider rules.\n\n${drift}`)
  }
}

async function checkVisibility() {
  const agent = createAgent('ptc-visibility')
  const tools = agent.ctx.get('tools')
  const step = ToolStep.capture(tools, agent)
  const before = await declaration(agent, step)
  assert.match(before.sdk, /Promise\.all\(\[[\s\S]*?tools\.read\(/)
  const release = tools.restrict({ deny: ['read', 'write', 'apply_patch', 'glob'] })
  const pinned = await declaration(agent, step)
  assert.deepEqual({ entry: pinned.entry, sdk: pinned.sdk }, { entry: before.entry, sdk: before.sdk })
  const hidden = await declaration(agent)
  assert.doesNotMatch(hidden.sdk, /tools\.(?:read|write|apply_patch|glob)\b/)
  assert.match(hidden.sdk, /tools\.grep\(\{ literal: \['intro', 'missing'\]/)
  for (const name of ['tool:read', 'tool:write', 'tool:apply_patch', 'tool:glob']) {
    assert.equal(hidden.sections.get(name) ?? '', '', name)
  }
  assert.ok(hidden.sections.get('tool:grep'))
  release()
  assert.deepEqual(await declaration(agent), before)
}

async function runCode(agent, id, args) {
  const { results } = await ctx.tools.execute({
    agent,
    toolStep: ToolStep.capture(ctx.tools, agent),
    signal: AbortSignal.timeout(15000),
    calls: [{ type: 'tool-call', id, name: 'run_code', arguments: JSON.stringify(args) }],
  })
  return results[0].result
}

async function checkExternalBinding(agent) {
  const parameters = {
    type: 'object', required: ['query'],
    properties: { query: { type: 'string', minLength: 1 } },
  }
  const shared = Object.freeze({
    name: 'external_search', description: 'Return the query.', parameters,
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute({ query }) { return query },
  })
  const remove = ctx.tools.register(shared)
  const { sdk } = await declaration(agent)
  assert.match(sdk, /tools\.external_search:[\s\S]*query: string/)
  const result = await runCode(agent, 'external-binding', {
    description: 'Verify external binding schema projection',
    code: "inspect(await tools.external_search({ query: 'from-sdk' }))",
  })
  assert.equal(result.isError, false, result.error?.message)
  assert.match(result.value.logs.join(''), /from-sdk/)
  assert.equal(ctx.tools.getRegistration(shared.name), shared)
  assert.equal(shared.parameters.properties.query.minLength, 1)
  remove()
  assert.doesNotMatch((await declaration(agent)).sdk, /tools\.external_search/)
}

async function checkRead(agent, sdk) {
  const read = ctx.tools.getRegistration('read')
  const { offset, limit } = read.parameters.properties
  assert.ok(sdk.includes(offset.description))
  assert.ok(sdk.includes(limit.description))
  const original = read.origin
  assert.notEqual(read.execute, original.execute)
  assert.deepEqual(read.parameters.required, original.parameters.required)
  assert.deepEqual(read.parameters.properties.file_path, original.parameters.properties.file_path)
  assert.equal(offset.type, original.parameters.properties.offset.type)
  assert.equal(limit.type, original.parameters.properties.limit.type)
  const file = path.join(dir, 'window.txt')
  writeFileSync(file, 'hello\nworld\na\nb\nc\n')
  const args = `file_path: ${JSON.stringify(file)}`
  const window = await runCode(agent, 'ptc-window', {
    description: 'Check byte and line caps',
    code: [
      `const first = await tools.read({ ${args} })`,
      `const second = await tools.read({ ${args}, offset: first.lines.at(-1).number + 1, limit: 2 })`,
      `const last = await tools.read({ ${args}, offset: 3 })`,
      'inspect(first, second, last)',
    ].join('\n'),
  })
  assert.equal(window.isError, false, window.error?.message)
  const rendered = window.value.logs.join('\n')
  assert.match(rendered, /1: hello[\s\S]*Output capped\. Showing lines 1-1\. Use offset=2/)
  assert.match(rendered, /2: world/)
  assert.match(rendered, /3: a\n4: b[\s\S]*Use offset=5/)
  const invalid = await runCode(agent, 'ptc-over-limit', {
    description: 'Check configured read limit enforcement', code: `await tools.read({ ${args}, limit: 3 })`,
  })
  assert.equal(invalid.isError, true)
  assert.match(invalid.error.message, /less than or equal to 2/)
  const badPath = await runCode(agent, 'ptc-bad-path', {
    description: 'Check control-character path rejection on read and write',
    code: [
      'const caught = []',
      'for (const [name, args] of [["read", { file_path: "C:\\test\\window.txt" }], ["write", { file_path: "C:\\new\\file.txt", content: "x" }]]) {',
      '  try { await tools[name](args) } catch (error) { caught.push([error.toolName, error.message]) }',
      '}',
      'inspect(JSON.stringify(caught))',
    ].join('\n'),
  })
  assert.equal(badPath.isError, false, badPath.error?.message)
  const pathErrors = JSON.parse(badPath.value.logs.join(''))
  assert.equal(pathErrors.length, 2)
  assert.equal(pathErrors[0][0], 'read')
  assert.match(pathErrors[0][1], /control character/)
  assert.equal(pathErrors[1][0], 'write')
  assert.match(pathErrors[1][1], /control character/)
}

async function checkHostPolicy(agent, other, full, restricted) {
  await ctx.plugin(host('@deepseek-ai/dsh-exec-host').default)
  await ctx.plugin(host('@deepseek-ai/dsh-exec-host-policy'), { style: 'parameter' })
  const hosted = await declaration(agent)
  const hostParam = hosted.entry.parameters.properties.host
  assert.equal(hostParam.type, 'string')
  function withHost({ entry, sdk, sections }) {
    const properties = { ...entry.parameters.properties, host: hostParam }
    return { entry: { ...entry, parameters: { ...entry.parameters, properties } }, sdk, sections }
  }
  assert.deepEqual(hosted, withHost(full))
  assert.deepEqual(await declaration(other), withHost(restricted))
  setSandboxMode(agent.session, 'read-only')
  assert.deepEqual(await declaration(agent), withHost(restricted))
  setSandboxMode(agent.session, 'danger-full-access')
  assert.deepEqual(await declaration(agent), hosted)

  const restored = createAgent(agent.id, await agent.session.readEvents())
  assert.deepEqual(await declaration(restored), hosted)
  const payload = { agent: restored, messages: [], turn: 1, step: 1, signal: AbortSignal.timeout(5000) }
  const decision = await ctx.waterfall(scopeTarget(restored, restored), 'agent/pre-step', payload,
    async () => ({ kind: 'enter', messages: [] }))
  assert.equal(decision.messages.length, 1)
  assert.equal(decision.messages[0].source.kind, 'ptc-mode')
  assert.match(decision.messages[0].content[0].text, /fresh persistent PTC environment for `run_code`/)

  const release = restored.ctx.get('tools').guard(exec => {
    if (exec.name === 'glob' && exec.parent) return 'Nested glob denied by scoped guard'
  })
  const denied = await runCode(restored, 'ptc-guard', {
    host: 'local',
    description: 'Check nested guard enforcement',
    code: `await tools.glob({ pattern: '*.java', path: ${JSON.stringify(dir)} })`,
  })
  release()
  assert.equal(denied.isError, true)
  assert.match(denied.error.message, /Nested glob denied by scoped guard/)
}

const temp = path.resolve('.local/temp')
mkdirSync(temp, { recursive: true })
const dir = mkdtempSync(path.join(temp, 'grep-'))
try {
  await ctx.plugin(SessionDataService)
  for (const name of [
    'session-projection', 'system-prompt', 'tools', 'fs-local', 'working-directory',
    'subprocess-local', 'sandbox-local', 'sandbox-policy',
  ]) {
    await ctx.plugin(host(`@deepseek-ai/dsh-${name}`).default)
  }
  await ctx.plugin(host('@deepseek-ai/dsh-ptc-runtime-node').default, { disableNodeApi: true })
  await ctx.plugin(filesPlugin, { readLimit: 2, readMaxBytes: 6 })
  const registration = ctx.plugin(search, { sampleOverCapGlobResults: false })
  await registration
  const agent = createAgent('ptc-switch')
  const other = createAgent('ptc-restricted')
  setSandboxMode(other.session, 'read-only')
  const nativeRoot = ctx.plugin(ptc)
  await nativeRoot
  const native = await declaration(other)
  await nativeRoot.dispose()
  await ctx.plugin(registry)
  assert.deepEqual(ctx.tools.getAll().map(tool => tool.name), ['run_code'])
  const restricted = await declaration(other)
  assert.deepEqual(restricted.entry, { ...native.entry, description: restricted.entry.description })
  assert.doesNotMatch(restricted.entry.description, /TypeScript REPL|inspect\(|Promise\.all|exitCode|jobId|apply_patch/)
  assert.doesNotMatch(restricted.sdk, /Approved sandbox escalations/)
  const instructions = ctx.get('ptcRuntime').executionInstructions.split(/(?<=\.) /)
  for (const sentence of instructions) {
    if (sentence.startsWith('Use the raw form of a template literal') || sentence.startsWith('Write file contents as an array')) continue
    assert.ok(restricted.sdk.includes(sentence) || restricted.entry.description.includes(sentence), sentence)
  }
  assert.match(restricted.sdk, /pattern\?: RegExp \| string \| \(RegExp \| string\)\[\];/)
  assert.equal(
    declarations(restricted.sdk),
    declarations(native.sdk).replace('pattern?: string | string[];', 'pattern?: RegExp | string | (RegExp | string)[];'),
  )
  checkExamples()
  await checkVisibility()
  assert.deepEqual(await declaration(agent), restricted)
  assert.deepEqual(restricted.entry.parameters.properties.sandbox_permissions.enum, ['workspace-write', 'danger-full-access'])
  assert.equal(restricted.entry.parameters.properties.justification.type, 'string')
  assert.match(restricted.entry.description, /A sandbox escalation/)
  setSandboxMode(agent.session, 'danger-full-access')
  const full = await declaration(agent)
  assert.equal(full.sdk, restricted.sdk)
  const { code: codeParam, description, timeoutMs } = restricted.entry.parameters.properties
  assert.equal(timeoutMs.type, 'number')
  assert.deepEqual(full.entry.parameters, {
    ...restricted.entry.parameters,
    properties: { code: codeParam, description, timeoutMs },
  })
  assert.deepEqual(full.entry.parameters.required, ['code', 'description'])
  assert.doesNotMatch(full.entry.description, /escalation|Request wider access/)
  assert.match(full.entry.description, /current directory/)
  await checkExternalBinding(agent)
  await checkRead(agent, full.sdk)
  assert.deepEqual(await declaration(other), restricted)
  setSandboxMode(agent.session, 'workspace-write')
  assert.deepEqual(await declaration(agent), restricted)
  setSandboxMode(agent.session, 'danger-full-access')
  assert.deepEqual(await declaration(agent), full)
  const validation = { code: 'inspect(1)', description: 'Check native permission validation' }
  const invalid = await runCode(agent, 'ptc-invalid', { ...validation, justification: 'unpaired' })
  assert.equal(invalid.error.info.code, 'SANDBOX_ESCALATION_INVALID_ARGUMENT')
  const unavailable = await runCode(other, 'ptc-restricted', {
    ...validation,
    sandbox_permissions: 'workspace-write',
    justification: 'Check that approval is required.',
  })
  assert.equal(unavailable.error.info.code, 'SANDBOX_ESCALATION_UNAVAILABLE')

  const grep = ctx.tools.getRegistration('grep')
  const sdk = ptc.renderToolsSdk([grep])
  assert.match(sdk, /literal\?: string \| string\[\]/)
  assert.match(sdk, /pattern\?: string \| string\[\]/)
  assert.deepEqual(grep.origin.parameters.required, ['pattern'])
  for (const args of [{}, { literal: 'x', pattern: 'y' }, { literal: '' }, { literal: [] }, { literal: ['x', ''] }, { pattern: '' }, { pattern: [] }, { pattern: ['x', ''] }, { pattern: '\bword' }, { literal: '\bword' }, { literal: 'x', path: 'a\tb' }, { literal: 'x', include: '!foo' }]) {
    await assert.rejects(grep.execute(args, { signal: AbortSignal.timeout(2000) }), { code: 'INVALID_ARGS' })
  }

  const terms = ['.copy(', 'a|b', '--help', String.raw`C:\src\x`, '^$.*+?()[]{}|', ' 中文 ', 'foo(bar)', 'src/foo']
  const lines = [...terms, 'Xcopy(', 'a', 'b', '中文', 'foobar'].join('\n')
  writeFileSync(path.join(dir, 'Search.java'), lines)
  writeFileSync(path.join(dir, 'Excluded.txt'), lines)
  const multiTerms = ['.copy(', 'a|b', String.raw`C:\src\x`, '.copy(']
  const code = `
    const path = ${JSON.stringify(dir)}
    const terms = ${JSON.stringify(terms)}
    const search = async literal => (await tools.grep({ literal, path, include: '*.java' })).matches.map(m => m.line)
    const searchRe = async pattern => (await tools.grep({ pattern, path, include: '*.java' })).matches.map(m => m.line)
    const hits = await Promise.all(terms.map(search))
    const multi = await tools.grep({ literal: ${JSON.stringify(multiTerms)}, path, include: '*.java' })
    const regex = await tools.grep({ pattern: '^(a|b)$', path, include: '*.java' })
    const regexLit = await searchRe(/\\bfoo\\(bar\\)/)
    const slashRe = await searchRe(/src\\/foo/gu)
    const scopedFlags = await searchRe([/\\.COPY\\(/i, /FOO\\(bar\\)/])
    const retainedRe = /\\.copy\\(/i
    const files = await tools.glob({ pattern: '*.java', path })
    inspect(JSON.stringify({
      hits, multi: multi.matches.map(m => m.line), regex: regex.matches.map(m => m.line),
      regexLit, slashRe, scopedFlags, files: files.paths,
    }))
  `
  const result = await runCode(agent, 'ptc-check', { code, description: 'Verify literal and regex searches' })
  assert.equal(result.isError, false, JSON.stringify(result.content))
  const { hits, multi, regex, regexLit, slashRe, scopedFlags, files } = JSON.parse(result.value.logs.join(''))
  assert.deepEqual(hits, terms.map(term => [term]))
  assert.deepEqual(multi, ['.copy(', 'a|b', String.raw`C:\src\x`])
  assert.deepEqual(regex, ['a', 'b'])
  assert.deepEqual(regexLit, ['foo(bar)'])
  assert.deepEqual(slashRe, ['src/foo'])
  assert.deepEqual(scopedFlags, ['.copy('])
  assert.deepEqual(files.map(file => path.basename(file)), ['Search.java'])

  const retainedFollowup = await runCode(agent, 'ptc-retained-re', {
    description: 'Verify retained RegExp variable and guard diagnostics across calls',
    code: [
      `const retained = await tools.grep({ pattern: retainedRe, path: ${JSON.stringify(dir)}, include: '*.java' })`,
      'const errors = []',
      'for (const run of [',
      `  () => tools.grep({ pattern: /foo/s, path: ${JSON.stringify(dir)} }),`,
      `  () => tools.grep({ pattern: new RegExp(''), path: ${JSON.stringify(dir)} }),`,
      `  () => tools.grep({ literal: /foo/, path: ${JSON.stringify(dir)} }),`,
      `  () => tools.grep({ pattern: '\\bfoo', path: ${JSON.stringify(dir)} }),`,
      `  () => tools.grep({ pattern: 'reset_table(', path: ${JSON.stringify(dir)} }),`,
      `  () => tools.glob({ pattern: '*.java', path: 'C:\\new\\dir' }),`,
      ']) {',
      '  try { await run() } catch (e) { errors.push([e.name, e.toolName, e.message]) }',
      '}',
      'inspect(JSON.stringify({ retained: retained.matches.map(m => m.line), errors }))',
    ].join('\n'),
  })
  assert.equal(retainedFollowup.isError, false, retainedFollowup.error?.message)
  const followup = JSON.parse(retainedFollowup.value.logs.join(''))
  assert.deepEqual(followup.retained, ['.copy('])
  assert.equal(followup.errors.length, 6)
  assert.equal(followup.errors[0][0], 'ToolCallError')
  assert.equal(followup.errors[0][1], 'grep')
  assert.match(followup.errors[0][2], /dotAll|line-by-line/)
  assert.match(followup.errors[1][2], /non-empty/)
  assert.match(followup.errors[2][2], /literal accepts exact text/)
  assert.match(followup.errors[3][2], /backspace/)
  assert.match(followup.errors[4][2], /JS regex literal/)
  assert.equal(followup.errors[5][1], 'glob')
  assert.match(followup.errors[5][2], /control character/)

  const syntaxErr = await runCode(agent, 'ptc-syntax-clean', {
    description: 'Verify syntax errors do not leak internal prelude',
    code: 'const broken = [1, 2;',
  })
  assert.equal(syntaxErr.isError, true)
  assert.doesNotMatch(syntaxErr.error.message, /wrappedGrep|rawGrep/)
  await checkHostPolicy(agent, other, full, restricted)
  await registration.dispose()
  assert.equal(ctx.tools.getRegistration('grep'), undefined)
  assert.equal(ctx.tools.getRegistration('glob'), undefined)
  console.log('PTC run_code permissions, SDK, host, restore, nested guard, grep and glob smoke test passed')
} finally {
  assert.equal(path.dirname(dir), temp)
  rmSync(dir, { recursive: true, force: true })
  await ctx.fiber.dispose()
}
