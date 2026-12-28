import assert from 'node:assert/strict'
import { AsyncResource } from 'node:async_hooks'
import { createRequire, registerHooks } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { encodeAnswer, FEEDBACK_SOURCE_KIND, parseFeedback, planRef, requestOf } from '../../components/plan/protocol.js'

const anchor = pathToFileURL(path.join(process.env.DSH_INSTALL_DIR, 'package.json'))
const host = createRequire(anchor)
const { Context } = host('@deepseek-ai/cordis')
const { createScope, scopeTarget } = host('@deepseek-ai/dsh-scope')
const { ToolStep } = host('@deepseek-ai/dsh-tools/pipeline')
const { UserQuestionError } = host('@deepseek-ai/dsh-user-questions')
const { default: Plan } = host('@deepseek-ai/dsh-plan-mode')
const peers = registerHooks({
  resolve(name, context, next) {
    if (name.startsWith('@deepseek-ai/') && context.parentURL?.includes('/components/plan/')) {
      return next(name, { ...context, parentURL: anchor.href })
    }
    return next(name, context)
  },
})

const plan = '# Draft\r\n\nHello 🌈'
const meteo = await import('../../components/plan/index.js')
peers.deregister()

async function run(presetName) {
  const ptc = presetName === 'ptc'
  const ctx = new Context()
  const agents = new Map()
  const units = new Map()
  const pauses = new Set()
  const deliveries = []
  let response
  let rejectExitWrite = false

  function makeAgent(id, preset) {
    const events = []
    const session = {
      id, header: { id, agentPreset: preset }, events,
      append(type, data) {
        if (rejectExitWrite && type === 'plan/mode' && !data.active) throw new Error('Injected append failure')
        const event = { type, data, seq: events.length + 1 }
        events.push(event)
        ctx.emit(scopeTarget(session, agent), 'session/event', session, event)
        return event
      },
    }
    const agent = {
      id, session,
      inject(message) {
        session.append('agent/inbox/spliced', { target: 'next-step', start: 0, inserted: [message] })
      },
    }
    agents.set(id, agent)
    session.append('turn/start', { turn: 1 })
    return agent
  }

  async function boundary(agent) {
    const payload = { agent, signal: AbortSignal.timeout(5000), turn: 1, step: 2 }
    return ctx.waterfall(scopeTarget(agent, agent), 'agent/pre-step', payload,
      async () => ({ kind: 'enter', messages: [], startsRequestSeries: true }))
  }

  async function execute(agent, id) {
    const code = `try { await tools.exit_plan_mode({plan:${JSON.stringify(plan)}}) } catch (error) { inspect(error.message) }` + (id === 'outer-error' ? 'throw Error("failed")' : '')
    const call = ptc
      ? { type: 'tool-call', name: 'run_code', id, arguments: JSON.stringify({ code, description: 'Check review' }) }
      : { type: 'tool-call', name: 'exit_plan_mode', id, arguments: JSON.stringify({ plan }) }
    let nested
    const release = ctx.on('tools/result', (exec, result) => {
      if (exec.name === 'exit_plan_mode' && exec.rootCallId === id) nested = result
    })
    const tools = ctx.get('tools')
    const batch = await tools.execute({
      calls: [call], agent, log: { turn: 1, step: 1 },
      toolStep: ToolStep.capture(tools, agent), signal: AbortSignal.timeout(5000),
    })
    release()
    if (ptc) assert.ok(nested, JSON.stringify(batch.results[0].result))
    return nested ?? batch.results[0].result
  }

  try {
    ctx.provide('agents', {
      get: id => agents.get(id), list: () => [...agents.values()],
      turnBoundaryOf: () => ({ openTurnStartSeq: 1 }),
    })
    ctx.provide('sessionProjections', {
      async register(unit) {
        units.set(unit.key, unit)
        return { stateOf: session => session.events.reduce(unit.apply, unit.init(session.header, 0)) }
      },
    })
    for (const name of ['system-prompt', 'tools', 'user-questions']) {
      await ctx.plugin(host(`@deepseek-ai/dsh-${name}`).default)
    }
    if (ptc) {
      for (const name of ['fs-local', 'working-directory', 'subprocess-local', 'sandbox-local', 'sandbox-policy', 'ptc-runtime-node']) {
        await ctx.plugin(host(`@deepseek-ai/dsh-${name}`).default)
      }
    }
    await ctx.plugin(host(`@deepseek-ai/dsh-tool-registry-${ptc ? 'ptc' : 'native'}`))
    ctx.on('agent/paused', ({ id }) => { assert.ok(!pauses.has(id)); pauses.add(id) })
    ctx.on('agent/resumed', ({ id }) => assert.ok(pauses.delete(id)))
    ctx.on('user-questions/request', async (request, next) => {
      deliveries.push(request.questions.length)
      return response(request, next)
    })
    const agent = makeAgent('trial', presetName)
    const preset = createScope(ctx, {})
    const scoped = createScope(preset.ctx, agent, { parent: host('@deepseek-ai/dsh-scope').scopeOf(preset.ctx) })
    agent.ctx = scoped.ctx
    await preset.ctx.plugin(Plan, { section: 'Plan first.' })
    const controller = preset.ctx.get('planMode')
    controller.set(agent, true)
    await boundary(agent)
    assert.equal(controller.get(agent).active, true)
    response = ({ questions }) => ({ answers: [{ id: questions[0].id, selected: ['Keep planning'] }] })
    const disabled = preset.ctx.plugin(meteo, { mode: 'native' })
    await disabled
    const systemPrompt = ctx.get('systemPrompt')
    const { scopeOf } = host('@deepseek-ai/dsh-scope')
    const assembleFor = async target => {
      if (target.ctx) {
        return systemPrompt.assemble({ session: target.session, scope: scopeOf(target.ctx), agent: target })
      }
      const targetScope = createScope(preset.ctx, target, { parent: scopeOf(preset.ctx) })
      try { return await systemPrompt.assemble({ session: target.session, scope: scopeOf(targetScope.ctx), agent: target }) }
      finally { await targetScope.dispose() }
    }
    assert.equal((await assembleFor(agent)).sections.some(s => s.name === 'meteo-plan:policy'), false)
    const native = await execute(agent, 'native')
    assert.equal(native.error?.info?.code, 'PLAN_REVISION_REQUESTED', JSON.stringify(native))
    assert.deepEqual(deliveries, [1])
    assert.equal(pauses.size, 0)
    console.log(presetName, 'native scoped review passed')
    await disabled.dispose()
    const plugin = preset.ctx.plugin(meteo, { mode: 'enhanced' })
    await plugin
    const fresh = makeAgent('fresh-' + presetName, presetName)
    assert.equal((await assembleFor(fresh)).sections.find(s => s.name === 'meteo-plan:policy')?.text ?? '', '')
    const sub = makeAgent('sub-' + presetName, presetName)
    sub.session.header.origin = 'subagent'
    sub.session.append('plan/mode', { active: true })
    assert.equal((await assembleFor(sub)).sections.find(s => s.name === 'meteo-plan:policy')?.text ?? '', '')
    const activeAssembly = await assembleFor(agent)
    const policyNames = activeAssembly.sections.map(s => s.name)
    assert.ok(policyNames.indexOf('meteo-plan:policy') > policyNames.indexOf('plan:status'))
    const enhancedPolicyText = activeAssembly.sections.find(s => s.name === 'meteo-plan:policy')?.text
    assert.match(enhancedPolicyText, /plan-review-feedback/)
    const unit = units.get('meteoPlanReview')
    const replay = () => unit.stateSchema.parse(agent.session.events.reduce(unit.apply, unit.init(agent.session.header, 0)))
    const latest = () => replay().view.reviews.at(-1)
    const nativeAnswer = response
    const approve = ({ questions }) => encodeAnswer(requestOf(questions), 'approve')
    const tools = scoped.ctx.get('tools')
    const definition = tools.getRegistration('exit_plan_mode', agent)
    const shadow = tools.register({ ...definition })
    assert.notEqual(tools.getRegistration('exit_plan_mode', agent), definition)
    await execute(agent, 'shadow')
    shadow()
    assert.deepEqual(deliveries.splice(1), [1])
    assert.equal(latest().requestId, undefined)

    const detached = new AsyncResource('outside-review')
    const loseContext = ctx.on('tools/execute', (exec, next) => exec.name === 'exit_plan_mode'
      ? detached.runInAsyncScope(next) : next())
    assert.equal((await execute(agent, 'detached')).isError, true)
    assert.deepEqual(deliveries, [1])
    loseContext()
    detached.emitDestroy()

    response = ({ questions }) => {
      agent.session.append('command/run', { commandId: 'manual', name: 'plan', args: 'off' })
      return approve({ questions })
    }
    assert.equal((await execute(agent, 'race')).isError, true)
    assert.equal(controller.get(agent).pending, undefined)
    assert.equal(pauses.size, 0)
    agent.session.append('command/done', { commandId: 'manual', kind: 'error' })

    response = approve
    const rewrite = ctx.on('tools/post-execute', (exec, result, next) => exec.name === 'exit_plan_mode'
      ? { kind: 'accept', content: [{ type: 'text', text: 'replacement' }] } : next())
    await execute(agent, 'rewrite')
    rewrite()
    assert.equal(latest().outcome, 'unconfirmed')
    assert.equal((await boundary(agent)).kind, 'reject')
    await boundary(agent)
    assert.deepEqual(controller.get(agent), { active: true })

    await execute(agent, 'failed-write')
    const reject = ctx.on('agent/pre-step', async () => ({ kind: 'reject' }))
    assert.equal((await boundary(agent)).kind, 'reject')
    reject()
    assert.equal(controller.get(agent).active, true)
    rejectExitWrite = true
    assert.equal((await boundary(agent)).kind, 'reject')
    rejectExitWrite = false
    assert.deepEqual(controller.get(agent), { active: true, pending: false })
    agent.session.append('turn/end', { turn: 1 })
    agent.session.append('turn/start', { turn: 1 })
    await boundary(agent)
    assert.deepEqual(controller.get(agent), { active: true })
    assert.deepEqual(deliveries.splice(1), [2, 2, 2])
    assert.equal(pauses.size, 0)

    response = nativeAnswer
    const outsider = makeAgent('other', presetName)
    await ctx.get('userQuestions').ask({ agent: outsider, signal: AbortSignal.timeout(5000),
      questions: [{ id: 'other', question: 'Continue?', options: [{ label: 'Keep planning' }] }] })
    assert.deepEqual(deliveries.splice(1), [1])
    response = ({ questions }) => {
      assert.equal(pauses.size, 2)
      const requestId = requestOf(questions)
      assert.ok(requestId)
      return encodeAnswer(requestId, 'revise', { v: 1, requestId, batchId: crypto.randomUUID(), decision: 'revise',
        ref: planRef(agent.id, questions[0].intent.callId, plan), comments: [], instruction: 'Revise tests' })
    }
    const revision = await execute(agent, 'edit')
    assert.deepEqual(deliveries, [1, 2], JSON.stringify(revision))
    assert.equal(revision.error?.info?.code, 'PLAN_REVISION_REQUESTED', JSON.stringify(revision))
    assert.equal(latest().outcome, 'revision')
    assert.equal(latest().queued, true)
    assert.equal(latest().admitted, false)
    const inserted = agent.session.events.filter(event => event.type === 'agent/inbox/spliced').flatMap(event => event.data.inserted)
    assert.equal(inserted.length, 1)
    assert.equal(inserted[0].source.kind, FEEDBACK_SOURCE_KIND)
    assert.equal(inserted[0].source.form, 'notice')
    assert.equal(inserted[0].source.summary, 'Plan revision requested (general instruction)')
    assert.equal(parseFeedback(inserted[0]).decision, 'revise')
    assert.equal(JSON.parse(inserted[0].content[0].text).v, 2)
    agent.session.append('user/message', inserted[0])
    assert.equal(latest().admitted, true)
    assert.equal(pauses.size, 0)
    response = () => { throw new UserQuestionError('Dismiss', 'ASK_CANCELLED') }
    assert.equal((await execute(agent, 'cancel')).value.approved, false)
    assert.equal(latest().outcome, 'dismissed')
    response = (_, next) => next()
    assert.equal((await execute(agent, 'offline')).error.info.code, 'NO_PROVIDER')
    response = approve
    const block = ctx.on('tools/post-execute', (exec, result, next) => exec.name === 'exit_plan_mode'
      ? { kind: 'block', feedback: [{ type: 'text', text: 'blocked' }] } : next())
    assert.equal((await execute(agent, 'blocked')).isError, true)
    block()
    await boundary(agent)
    assert.equal(controller.get(agent).active, true)
    response = ({ questions }) => {
      const requestId = requestOf(questions)
      return encodeAnswer(requestId, 'approve', { v: 1, requestId, batchId: crypto.randomUUID(), decision: 'approve',
        ref: planRef(agent.id, questions[0].intent.callId, plan), comments: [], instruction: 'Apply the small approved edit and execute.' })
    }
    const notedApproval = await execute(agent, 'approve-with-note')
    assert.equal(notedApproval.value?.approved, true, JSON.stringify(notedApproval))
    const noteMessage = agent.session.events.filter(event => event.type === 'agent/inbox/spliced').flatMap(event => event.data.inserted)
      .find(message => parseFeedback(message)?.decision === 'approve')
    assert.ok(noteMessage)
    assert.equal(noteMessage.source.kind, FEEDBACK_SOURCE_KIND)
    assert.equal(noteMessage.source.form, 'notice')
    assert.equal(noteMessage.source.summary, 'Plan approved with execution notes (general instruction)')
    assert.equal(JSON.parse(noteMessage.content[0].text).decision, 'approve')
    agent.session.append('user/message', noteMessage)
    assert.equal(latest().outcome, 'approved')
    assert.equal(latest().admitted, true)
    assert.deepEqual(controller.get(agent), { active: true, pending: false })
    assert.equal((await boundary(agent)).startsRequestSeries, true)
    assert.equal(replay().view.active, false)
    assert.equal((await assembleFor(agent)).sections.find(s => s.name === 'meteo-plan:policy')?.text, enhancedPolicyText)
    controller.set(agent, true)
    await boundary(agent)
    if (ptc) {
      await execute(agent, 'outer-error')
      await boundary(agent)
      assert.equal(controller.get(agent).active, true)
      assert.equal(latest().outcome, 'failed')
    }
    const approval = await execute(agent, 'approve')
    assert.equal(approval.value?.approved, true, JSON.stringify(approval))
    assert.equal(latest().outcome, 'approved')
    assert.deepEqual(controller.get(agent), { active: true, pending: false })
    assert.equal((await boundary(agent)).startsRequestSeries, true)
    assert.equal(replay().view.active, false)
    assert.equal(pauses.size, 0)
    assert.deepEqual(deliveries, [1, ...Array(ptc ? 7 : 6).fill(2)])
    console.log(presetName, 'enhanced delivery, cancellation, replay and exit passed')
    controller.set(agent, true)
    await boundary(agent)
    const waiting = Promise.withResolvers()
    response = ({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      waiting.resolve()
    })
    const outstanding = execute(agent, 'unload')
    await waiting.promise
    await plugin.dispose()
    assert.equal((await assembleFor(agent)).sections.some(s => s.name === 'meteo-plan:policy'), false)
    assert.equal((await outstanding).isError, true)
    assert.equal(pauses.size, 0)
    assert.deepEqual(controller.get(agent), { active: true })
    response = nativeAnswer
    await execute(agent, 'after-unload')
    assert.deepEqual(deliveries.slice(-2), [2, 1])
    await scoped.dispose()
    await preset.dispose()
  } finally {
    await ctx.fiber.dispose()
  }
}

await Promise.all(['standard', 'cordis', 'ptc'].map(run))
