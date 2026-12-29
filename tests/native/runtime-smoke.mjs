import assert from 'node:assert/strict'
import test from 'node:test'
import { createMemoryAgent, loadDshHost, withHostPeerResolution } from '../helpers/dsh-host.mjs'

const { anchor, host } = loadDshHost()
const { Context } = host('@deepseek-ai/cordis')
const { SessionDataService } = host('@deepseek-ai/dsh-session-data')
const { setSandboxMode } = host('@deepseek-ai/dsh-sandbox-policy')
const { setApprovalPolicy } = host('@deepseek-ai/dsh-user-approval')
const { createScope } = host('@deepseek-ai/dsh-scope')
const { ToolStep } = host('@deepseek-ai/dsh-tools/pipeline')
const { PtcToolRegistry } = host('@deepseek-ai/dsh-tool-registry-ptc')

const { registry, Bash } = await withHostPeerResolution(anchor, async () => ({
  registry: await import('dsh-meteo-plugin-kit/native/registry'),
  Bash: (await import('dsh-meteo-plugin-kit/bash/executor')).default,
}))

async function mountTools(ctx, mode) {
  await ctx.plugin(SessionDataService)
  for (const name of ['session-projection', 'system-prompt', 'tools', 'subprocess-local', 'sandbox-local', 'user-approval']) {
    await ctx.plugin(host(`@deepseek-ai/dsh-${name}`).default)
  }
  await ctx.plugin(host('@deepseek-ai/dsh-sandbox-policy').default, { mode })
  for (const name of ['fs-sandbox', 'working-directory', 'ptc-runtime-node']) {
    await ctx.plugin(host(`@deepseek-ai/dsh-${name}`).default)
  }
  await ctx.plugin(host('@deepseek-ai/dsh-tool-registry-native'))
  await ctx.plugin(host('@deepseek-ai/dsh-shell-env'))
  const bash = ctx.isolate('shell')
  await bash.plugin(Bash, { cwd: process.cwd() })
  await bash.plugin(host('@deepseek-ai/dsh-tool-bash'))
  const pwsh = ctx.isolate('shell')
  await pwsh.plugin(host('@deepseek-ai/dsh-pwsh-sandbox').default, { cwd: process.cwd() })
  await pwsh.plugin(host('@deepseek-ai/dsh-tool-pwsh'))
  await ctx.plugin(host('@deepseek-ai/dsh-tool-fs'))
  // The named program entry uses DSH's real program schema without connecting to a desktop.
  ctx.tools.include(new PtcToolRegistry(ctx, { name: 'cua_run_code', description: 'Run a computer program.' }))
  ctx.tools.register({
    name: 'mcp_business',
    description: 'Explain a business decision.',
    parameters: { type: 'object', properties: { sandbox_permissions: { type: 'string' }, justification: { type: 'string' } } },
    output: { schema: { type: 'string' }, render: () => [] },
    async execute() { return 'ok' },
  })
}

const createAgent = (ctx, parent, id, events = []) => createMemoryAgent(host, ctx, { id, parent, events })

async function declarations(agent) {
  const tools = agent.ctx.get('tools')
  const toolStep = ToolStep.capture(tools, agent)
  const prompt = await agent.ctx.get('systemPrompt').assemble({ scope: agent, agent, session: agent.session, toolStep })
  for (const entry of prompt.tools) {
    assert.ok(toolStep.declares(tools.get(entry.name, agent)), entry.name)
  }
  return prompt.tools
}

const targets = ['bash', 'pwsh', 'write', 'edit', 'apply_patch', 'cua_run_code']

function checkFullAccess(native, full) {
  assert.deepEqual(full.map(tool => tool.name), native.map(tool => tool.name))
  for (const name of [...targets, 'read', 'mcp_business']) assert.ok(native.some(tool => tool.name === name), name)
  for (const [index, original] of native.entries()) {
    const entry = full[index]
    if (!targets.includes(entry.name)) {
      assert.deepEqual(entry, original)
      continue
    }
    const { sandbox_permissions, justification, ...properties } = original.parameters.properties
    assert.deepEqual(sandbox_permissions.enum, ['workspace-write', 'danger-full-access'], entry.name)
    assert.equal(justification.type, 'string', entry.name)
    assert.deepEqual(entry.parameters, { ...original.parameters, properties })
    if (entry.name === 'cua_run_code') {
      assert.match(original.description, /A sandbox escalation/)
      assert.match(entry.description, /current directory/)
      assert.doesNotMatch(entry.description, /escalation|Request wider access/)
      assert.equal(properties.timeoutMs.type, 'number')
    } else if (entry.name === 'pwsh') {
      assert.match(original.description, /escalate the exact command once or /)
      assert.doesNotMatch(entry.description, /escalate the exact command/)
      assert.match(entry.description, /EPERM[^.]+do not retry the command another way — restructure it to avoid capturing output\./)
    } else {
      assert.equal(entry.description, original.description)
    }
  }
}

async function execute(agent, name, args, step) {
  const tools = agent.ctx.get('tools')
  const { results } = await tools.execute({
    agent,
    toolStep: step ?? ToolStep.capture(tools, agent),
    signal: AbortSignal.timeout(15000),
    calls: [{ type: 'tool-call', id: crypto.randomUUID(), name, arguments: JSON.stringify(args) }],
  })
  return results[0].result
}

const command = { command: 'printf native-ok', description: 'Print a fixed test marker' }

async function checkExecution(agent, restricted) {
  const ok = await execute(agent, 'bash', { ...command, host: 'local' })
  assert.equal(ok.isError, false, JSON.stringify(ok.content))
  assert.equal(ok.value.exitCode, 0, ok.value.stderr.text)
  assert.equal(ok.value.stdout.text, 'native-ok')

  const invalid = await execute(agent, 'bash', { ...command, sandbox_permissions: 'workspace-write', justification: '' })
  assert.equal(invalid.error.info.code, 'SANDBOX_ESCALATION_INVALID_ARGUMENT')
  const unpaired = await execute(agent, 'pwsh', { ...command, justification: 'unpaired' })
  assert.equal(unpaired.error.info.code, 'SANDBOX_ESCALATION_INVALID_ARGUMENT')
  const release = agent.ctx.get('tools').guard(exec => exec.name === 'bash' ? 'Scoped guard denied Bash' : undefined)
  const guarded = await execute(agent, 'bash', command)
  release()
  assert.match(guarded.error.message, /Scoped guard denied Bash/)

  restricted.session.append('turn/start', { turn: 1 })
  const rejected = await execute(restricted, 'bash', {
    ...command,
    sandbox_permissions: 'workspace-write',
    justification: 'Check the approval decision.',
  })
  restricted.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  assert.equal(rejected.error.info.code, 'SANDBOX_ESCALATION_REJECTED')
  assert.ok(restricted.session.ownEvents().some(event => event.type === 'approval/decided' && event.data.outcome === 'rejected'))
}

async function checkDynamicTools(agent, other) {
  const tools = agent.ctx.get('tools')
  const late = { ...tools.getRegistration('write', agent), name: 'late' }
  const remove = tools.register(late)
  const step = ToolStep.capture(tools, agent)
  assert.equal(tools.get('late', agent).origin, late)
  assert.equal(tools.get('late', other), undefined)
  remove()
  assert.equal(tools.get('late', agent), undefined)
  assert.ok(!(await declarations(agent)).some(tool => tool.name === 'late'))
  const replacement = tools.register({ ...late })
  assert.equal(step.declares(tools.get('late', agent)), false)
  replacement()
  const lift = tools.restrict({ deny: ['pwsh'] })
  assert.equal(tools.get('pwsh', agent), undefined)
  assert.ok(!(await declarations(agent)).some(tool => tool.name === 'pwsh'))
  assert.equal(tools.get('pwsh', other).name, 'pwsh')
  lift()
  assert.equal(tools.get('pwsh', agent).name, 'pwsh')
}

async function setup(t, id, defaultMode) {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await mountTools(ctx, defaultMode)
  const preset = { id }
  const local = createScope(ctx, preset)
  const baseline = createAgent(ctx, undefined, 'baseline')
  const agent = createAgent(ctx, preset, 'switch')
  const other = createAgent(ctx, preset, 'restricted')
  setApprovalPolicy(other.session, 'never')
  setSandboxMode(other.session, 'read-only')
  const native = await declarations(baseline)
  await local.ctx.plugin(registry)
  return { ctx, preset, agent, other, baseline, native }
}

test('cordis: a full-access default does not hide escalation options in a restricted session', async t => {
  const { agent, other, native } = await setup(t, 'cordis', 'danger-full-access')
  assert.deepEqual(await declarations(other), native)
  checkFullAccess(native, await declarations(agent))
})

test('standard: changing access invalidates stale declarations and survives session restore', async t => {
  const { ctx, preset, agent, other, baseline, native } = await setup(t, 'standard', 'read-only')
  assert.deepEqual(await declarations(agent), native)
  setSandboxMode(agent.session, 'danger-full-access')
  const [full, restricted] = await Promise.all([declarations(agent), declarations(other)])
  checkFullAccess(native, full)
  assert.deepEqual(restricted, native)
  assert.deepEqual(await declarations(baseline), native)
  const oldStep = ToolStep.capture(ctx.tools, agent)
  setSandboxMode(agent.session, 'workspace-write')
  assert.deepEqual(await declarations(agent), native)
  const stale = await execute(agent, 'bash', command, oldStep)
  assert.equal(stale.error.info.code, 'UNKNOWN_TOOL')
  setSandboxMode(agent.session, 'danger-full-access')
  assert.deepEqual(await declarations(agent), full)
  await checkDynamicTools(agent, other)

  await ctx.plugin(host('@deepseek-ai/dsh-exec-host').default)
  await ctx.plugin(host('@deepseek-ai/dsh-exec-host-policy'), { style: 'parameter' })
  const hosted = await declarations(agent)
  assert.equal(hosted.find(tool => tool.name === 'bash').parameters.properties.host.type, 'string')
  checkFullAccess(await declarations(baseline), hosted)
  assert.deepEqual(await declarations(other), await declarations(baseline))
  const restored = createAgent(ctx, preset, agent.id, await agent.session.readEvents())
  assert.deepEqual(await declarations(restored), hosted)

  await t.test('local execution, argument validation, guard and approval', () => checkExecution(restored, other))
  await t.test('read-only Bash executes inside the session sandbox', async () => {
    const confined = await execute(other, 'bash', { ...command, host: 'local' })
    assert.equal(confined.isError, false, JSON.stringify(confined.content))
    assert.equal(confined.value.sandbox.mode, 'read-only')
    assert.match(confined.value.sandbox.enforcement, /^(?:partial|full)$/)
    assert.equal(confined.value.sandbox.denied, false)
    assert.equal(confined.value.exitCode, 0, JSON.stringify(confined.value))
    assert.equal(confined.value.stdout.text, 'native-ok')
  })
})
