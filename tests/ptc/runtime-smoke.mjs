import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

if (!process.env.DSH_INSTALL_DIR) throw new Error('Run this check from the DSH Desktop environment')
const anchor = pathToFileURL(path.join(process.env.DSH_INSTALL_DIR, 'package.json'))
const host = createRequire(anchor)
const { Context } = host('@deepseek-ai/cordis')
const { ArraySessionData, SessionDataService } = host('@deepseek-ai/dsh-session-data')
const { buildSessionHeader } = host('@deepseek-ai/dsh-session')
const { Session } = host('@deepseek-ai/dsh-session-store')
const { setSandboxMode } = host('@deepseek-ai/dsh-sandbox-policy')
const { createScope, scopeTarget } = host('@deepseek-ai/dsh-scope')
const { ToolStep } = host('@deepseek-ai/dsh-tools/pipeline')
const ptc = host('@deepseek-ai/dsh-tool-registry-ptc')

// Resolve this checkout's peer imports from Desktop without installing into the user's profile.
const peers = registerHooks({
  resolve(name, context, next) {
    if (name.startsWith('@deepseek-ai/') && context.parentURL?.includes('/components/ptc/')) {
      return next(name, { ...context, parentURL: anchor.href })
    }
    return next(name, context)
  },
})
const search = await import('dsh-meteo-plugin-kit/ptc/search')
const registry = await import('dsh-meteo-plugin-kit/ptc/registry')
peers.deregister()

const ctx = new Context()
function createAgent(id, events = []) {
  const header = buildSessionHeader(id, { cwd: process.cwd() })
  const data = new ArraySessionData({ header, events: [...events], inheritedEventCount: 0 }, ctx.get('sessionData'))
  const agent = { id, session: Session.fromData(data, { mode: events.length ? 'restore' : 'create' }) }
  agent.ctx = createScope(ctx, agent).ctx
  return agent
}

async function declaration(agent) {
  const tools = ctx.get('tools')
  const toolStep = ToolStep.capture(tools, agent)
  assert.ok(toolStep.declares(tools.get('run_code', agent)))
  const prompt = await ctx.get('systemPrompt').assemble({ agent, session: agent.session, scope: agent, toolStep })
  const sdk = prompt.sections.find(section => section.name === 'tools:sdk').text
  assert.match(sdk, /tools\.grep/)
  assert.match(prompt.sections.find(section => section.name === 'tools:ptc-only').text, /`run_code`/)
  assert.deepEqual(prompt.tools.map(tool => tool.name), ['run_code'])
  return { entry: prompt.tools[0], sdk }
}

async function runCode(agent, id, args) {
  const { results } = await ctx.tools.execute({
    agent, toolStep: ToolStep.capture(ctx.tools, agent), signal: AbortSignal.timeout(15000),
    calls: [{ type: 'tool-call', id, name: 'run_code', arguments: JSON.stringify(args) }],
  })
  return results[0].result
}

async function checkHostPolicy(agent, other, full, restricted) {
  await ctx.plugin(host('@deepseek-ai/dsh-exec-host').default)
  await ctx.plugin(host('@deepseek-ai/dsh-exec-host-policy'), { style: 'parameter' })
  const hosted = await declaration(agent)
  const hostParam = hosted.entry.parameters.properties.host
  assert.equal(hostParam.type, 'string')
  function withHost({ entry, sdk }) {
    const properties = { ...entry.parameters.properties, host: hostParam }
    return { entry: { ...entry, parameters: { ...entry.parameters, properties } }, sdk }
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
    host: 'local', description: 'Check nested guard enforcement',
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
    'subprocess-local', 'sandbox-local', 'sandbox-policy', 'ptc-runtime-node',
  ]) {
    await ctx.plugin(host(`@deepseek-ai/dsh-${name}`).default)
  }
  const registration = ctx.plugin(search, { sampleOverCapGlobResults: false })
  await registration
  const agent = createAgent('ptc-switch')
  const other = createAgent('ptc-restricted')
  setSandboxMode(other.session, 'read-only')
  const nativeRoot = ctx.plugin(ptc)
  await nativeRoot
  const restricted = await declaration(other)
  await nativeRoot.dispose()
  await ctx.plugin(registry)

  assert.deepEqual(ctx.tools.getAll().map(tool => tool.name), ['run_code'])
  assert.deepEqual(await declaration(agent), restricted)
  assert.ok(restricted.entry.parameters.properties.sandbox_permissions)
  assert.ok(restricted.entry.parameters.properties.justification)
  assert.match(restricted.entry.description, /A sandbox escalation/)
  setSandboxMode(agent.session, 'danger-full-access')
  const full = await declaration(agent)
  assert.equal(full.sdk, restricted.sdk)
  const { code: codeParam, description, timeoutMs } = restricted.entry.parameters.properties
  assert.deepEqual(full.entry.parameters, {
    ...restricted.entry.parameters, properties: { code: codeParam, description, timeoutMs },
  })
  assert.deepEqual(full.entry.parameters.required, ['code', 'description'])
  assert.doesNotMatch(full.entry.description, /escalation|Request wider access/)
  assert.match(full.entry.description, /current directory/)
  assert.deepEqual(await declaration(other), restricted)
  setSandboxMode(agent.session, 'workspace-write')
  assert.deepEqual(await declaration(agent), restricted)
  setSandboxMode(agent.session, 'danger-full-access')
  assert.deepEqual(await declaration(agent), full)
  const validation = { code: 'inspect(1)', description: 'Check native permission validation' }
  const invalid = await runCode(agent, 'ptc-invalid', { ...validation, justification: 'unpaired' })
  assert.equal(invalid.error.info.code, 'SANDBOX_ESCALATION_INVALID_ARGUMENT')
  const unavailable = await runCode(other, 'ptc-restricted', {
    ...validation, sandbox_permissions: 'workspace-write', justification: 'Check that approval is required.',
  })
  assert.equal(unavailable.error.info.code, 'SANDBOX_ESCALATION_UNAVAILABLE')

  const grep = ctx.tools.getRegistration('grep')
  const sdk = ptc.renderToolsSdk([grep])
  assert.match(sdk, /literal\?: string/)
  assert.match(sdk, /pattern\?: string/)
  assert.deepEqual(grep.origin.parameters.required, ['pattern'])
  for (const args of [{}, { literal: 'x', pattern: 'y' }, { literal: '' }, { pattern: '' }, { literal: 'x', include: '!foo' }]) {
    await assert.rejects(grep.execute(args, { signal: AbortSignal.timeout(2000) }), { code: 'INVALID_ARGS' })
  }

  const terms = ['nativeFull(', '.withIdentity(', '.copy(', 'LootCodecCanonicalizer.component(', 'a|b', '--help', String.raw`C:\src\x`, '^$.*+?()[]{}|', '中文', 'foo(bar)']
  const lines = [...terms, 'Xcopy(', 'LootCodecCanonicalizerXcomponent(', 'a', 'b', 'foobar'].join('\n')
  writeFileSync(path.join(dir, 'Search.java'), lines)
  writeFileSync(path.join(dir, 'Excluded.txt'), lines)
  const code = `
    const path = ${JSON.stringify(dir)}
    const terms = ${JSON.stringify(terms)}
    const search = async literal => (await tools.grep({ literal, path, include: '*.java' })).matches.map(m => m.line)
    const hits = await Promise.all(terms.map(search))
    const regex = await tools.grep({ pattern: '^(a|b)$', path, include: '*.java' })
    const files = await tools.glob({ pattern: '*.java', path })
    inspect(JSON.stringify({ hits, regex: regex.matches.map(m => m.line), files: files.paths }))
  `
  const result = await runCode(agent, 'ptc-check', { code, description: 'Verify literal and regex searches' })
  assert.equal(result.isError, false, JSON.stringify(result.content))
  const { hits, regex, files } = JSON.parse(result.value.logs.join(''))
  assert.deepEqual(hits, terms.map(term => [term]))
  assert.deepEqual(regex, ['a', 'b'])
  assert.deepEqual(files.map(file => path.basename(file)), ['Search.java'])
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
