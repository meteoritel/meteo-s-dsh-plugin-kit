import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { PLAN_STATUS } from '../../components/plan/prompt.js'
import { anchorAt } from '../../components/plan/protocol.js'
import { loadDshHost, withHostPeerResolution } from '../helpers/dsh-host.mjs'

const { anchor, host } = loadDshHost()
const { Context } = host('@deepseek-ai/cordis')
const { createScope, scopeOf, scopeTarget } = host('@deepseek-ai/dsh-scope')
const { ToolStep } = host('@deepseek-ai/dsh-tools/pipeline')
const { default: Plan } = host('@deepseek-ai/dsh-plan-mode')
const { meteo, api } = await withHostPeerResolution(anchor, async () => ({
  meteo: await import('../../components/plan/index.js'),
  api: await import('../../components/plan/http.js'),
}))

async function run(presetName) {
  const ptc = presetName === 'ptc'
  const ctx = new Context()
  const units = new Map()
  const events = []
  const messages = []
  let open = false
  let route
  let wakes = 0
  let rejectExit = false
  let failSteer = false
  const id = `trial-${presetName}`
  const session = {
    id, header: { id, agentPreset: presetName },
    append(type, data) {
      if (rejectExit && type === 'plan/mode' && !data.active) throw new Error('Injected exit failure')
      const event = { type, data, seq: events.length }
      events.push(event)
      if (type === 'turn/start') open = true
      if (type === 'turn/end') open = false
      ctx.emit(scopeTarget(session, agent), 'session/event', session, event)
      return event
    },
  }
  const agent = {
    id, session, status: 'idle',
    inject(message) {
      session.append('agent/inbox/spliced', { target: 'next-step', start: messages.length, inserted: [message] })
      messages.push(message)
    },
    steer(message) {
      if (failSteer) throw new Error('Injected steer failure')
      agent.inject(message)
      wakes++
    },
  }
  function start() {
    agent.status = 'running'
    session.append('turn/start', { turn: 1 })
  }
  function end() {
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    agent.status = 'idle'
    ctx.emit(scopeTarget(agent, agent), 'agent/status', { agent, status: 'idle' })
  }
  async function boundary(extra = [], { signal = AbortSignal.timeout(5000), next } = {}) {
    const payload = { agent, signal, turn: 1, step: 1, messages: [...messages.splice(0), ...extra] }
    const enter = async () => next ? next(payload.messages)
      : ({ kind: 'enter', messages: payload.messages, startsRequestSeries: true })
    return ctx.waterfall(scopeTarget(agent, agent), 'agent/pre-step', payload, enter)
  }
  async function execute(name, args, tail = '') {
    const callId = crypto.randomUUID()
    const code = `inspect(await tools.${name}(${JSON.stringify(args)}));${tail}`
    const call = ptc
      ? { type: 'tool-call', name: 'run_code', id: callId, arguments: JSON.stringify({ code, description: 'Exercise file tools' }) }
      : { type: 'tool-call', name, id: callId, arguments: JSON.stringify(args) }
    let nested
    const release = ctx.on('tools/result', (exec, result) => {
      if (exec.name === name && exec.rootCallId === callId) nested = result
    })
    const tools = ctx.get('tools')
    const batch = await tools.execute({ calls: [call], agent, log: { turn: 1, step: 1 },
      toolStep: ToolStep.capture(tools, agent), signal: AbortSignal.timeout(10000) })
    release()
    session.append('step/end', { turn: 1, step: 1 })
    const outer = batch.results[0].result
    if (ptc) assert.ok(nested, JSON.stringify(outer))
    if (nested?.concludesTurn) assert.ok(outer.concludesTurn, JSON.stringify(outer))
    return ptc ? nested : outer
  }
  async function program(code) {
    assert.ok(ptc, 'sequential program smoke applies to PTC')
    const callId = crypto.randomUUID()
    const nested = []
    const release = ctx.on('tools/result', (exec, result) => {
      if (exec.rootCallId === callId && exec.name.startsWith('plan_file_')) nested.push({ name: exec.name, result })
    })
    const call = { type: 'tool-call', name: 'run_code', id: callId,
      arguments: JSON.stringify({ code, description: 'Exercise sequential plan tools' }) }
    const tools = ctx.get('tools')
    const batch = await tools.execute({ calls: [call], agent, log: { turn: 1, step: 1 },
      toolStep: ToolStep.capture(tools, agent), signal: AbortSignal.timeout(10000) })
    release()
    session.append('step/end', { turn: 1, step: 1 })
    return { outer: batch.results[0].result, nested }
  }
  const replay = () => {
    const unit = units.get('meteoPlanFile')
    return unit.stateSchema.parse(events.reduce(unit.apply, unit.init(session.header, 0)))
  }
  const request = async (action, fields = {}, principal = 'owner') => {
    const body = { sessionId: id, planId: replay().view.planId, action, ...fields }
    const req = Readable.from([Buffer.from(JSON.stringify(body))])
    req.method = 'POST'
    req.headers = { 'content-type': 'application/json' }
    let response
    await route.handler(req, { setHeader() {}, end(text) { response = JSON.parse(text) } }, { principal: { kind: principal } })
    return response
  }
  const workspaceRegistry = { archivedSessionIds: [] }
  try {
    ctx.provide('agents', { get: key => key === id ? agent : undefined, list: () => [agent],
      turnBoundaryOf: () => ({ openTurnStartSeq: open ? 1 : null }) })
    ctx.provide('sessionProjections', {
      async register(unit) {
        units.set(unit.key, unit)
        return { stateOf: target => events.reduce(unit.apply, unit.init(target.header, 0)) }
      },
    })
    ctx.provide('webServer', { register(entry) { route = entry; return () => {} } })
    ctx.provide('sessionController', { resolveAgent: async () => ({ agent }) })
    ctx.provide('workspaceRegistry', workspaceRegistry)
    for (const name of ['system-prompt', 'tools', 'user-questions']) await ctx.plugin(host(`@deepseek-ai/dsh-${name}`).default)
    if (ptc) {
      for (const name of ['fs-local', 'working-directory', 'subprocess-local', 'sandbox-local', 'sandbox-policy', 'ptc-runtime-node']) {
        await ctx.plugin(host(`@deepseek-ai/dsh-${name}`).default)
      }
    }
    await ctx.plugin(host(`@deepseek-ai/dsh-tool-registry-${ptc ? 'ptc' : 'native'}`))
    await ctx.plugin(api)
    assert.equal(route.auth, 'required')
    const preset = createScope(ctx, {})
    const scoped = createScope(preset.ctx, agent, { parent: scopeOf(preset.ctx) })
    agent.ctx = scoped.ctx
    await preset.ctx.plugin(Plan, { section: 'Submit via exit_plan_mode.' })
    const controller = preset.ctx.get('planMode')
    const tools = ctx.get('tools')
    const registered = name => tools.getRegistration(name, agent)
    const section = async name => (await ctx.get('systemPrompt').assemble({ session, scope: scopeOf(agent.ctx), agent }))
      .sections.find(item => item.name === name)?.text ?? ''
    const policy = () => section('plan:policy')
    const status = () => section('plan:status')
    const initialEnhanced = preset.ctx.plugin(meteo, { mode: 'enhanced' })
    await initialEnhanced
    assert.equal(await policy(), '')
    assert.equal(await status(), '')
    await initialEnhanced.dispose()
    controller.set(agent, true)
    const native = preset.ctx.plugin(meteo, { mode: 'native' })
    await native
    assert.match(await policy(), /exit_plan_mode/)
    assert.equal(registered('plan_file_write'), undefined)
    ctx.on('user-questions/request', ({ questions }) => ({ answers: [{ id: questions[0].id, selected: ['Keep planning'] }] }))
    start()
    assert.equal((await execute('exit_plan_mode', { plan: '# Native' })).error.info.code, 'PLAN_REVISION_REQUESTED')
    await native.dispose()
    const plugin = preset.ctx.plugin(meteo, { mode: 'enhanced' })
    await plugin
    const activePolicy = await policy()
    assert.doesNotMatch(activePolicy, /exit_plan_mode/)
    assert.match(activePolicy, /plan_file_submit/)
    assert.match(await status(), /Plan mode is active/)
    assert.equal(registered('exit_plan_mode'), undefined)
    assert.ok(registered('plan_file_write'))
    await boundary()
    const write = await execute('plan_file_write', { content: '# Draft\r\nalpha beta', expectedRevision: null })
    assert.ok(!write.isError, JSON.stringify(write))
    const { revision, planId } = write.value
    assert.equal(replay().view.planId, planId)
    const edit = await execute('plan_file_edit', { baseRevision: revision, edits: [{ oldText: 'beta', newText: 'gamma' }] })
    assert.ok(!edit.isError, JSON.stringify(edit))
    const failed = await execute('plan_file_submit', { revision })
    assert.ok(failed.isError && !failed.concludesTurn)
    const readableAfterFailure = await execute('plan_file_read', {})
    assert.ok(!readableAfterFailure.isError, JSON.stringify(readableAfterFailure))
    assert.equal(readableAfterFailure.value.revision, edit.value.revision)
    const tail = 'try { await tools.plan_file_write({content:"# Wrong",expectedRevision:null}) } catch (e) { inspect(e.message) }'
    assert.ok((await execute('plan_file_submit', { revision: edit.value.revision }, tail)).concludesTurn)
    if (ptc) assert.ok(events.filter(e => e.type === 'tool/ptc-dispatch').at(-1).data.isError)
    rejectExit = true
    end()
    assert.equal(replay().view.exitReady, true)
    assert.equal(await policy(), activePolicy)
    assert.match(await status(), /waiting to leave plan mode/)
    rejectExit = false
    await request('retryExit')
    assert.equal(controller.get(agent).active, false)
    assert.equal(replay().view.phase, 'pending_approval')
    assert.equal(registered('plan_file_edit'), undefined)
    assert.equal(await policy(), activePolicy)
    assert.match(await status(), /Plan mode is inactive/)
    assert.equal(wakes, 0)
    assert.ok(!(await boundary()).messages.some(item => item.source.kind === 'meteo-plan'))
    assert.equal((await request('snapshot', {}, 'guest')).error.code, 'denied')
    workspaceRegistry.archivedSessionIds.push(id)
    assert.equal((await request('snapshot')).error.code, 'denied')
    workspaceRegistry.archivedSessionIds.pop()
    const { result: snapshot } = await request('snapshot')
    assert.equal(snapshot.content, '# Draft\nalpha gamma')
    const now = new Date().toISOString()
    const comment = { id: crypto.randomUUID(), ...anchorAt(snapshot.content, 8, 13), body: 'clarify', status: 'open', createdAt: now, updatedAt: now }
    const save = { revision: snapshot.revision, expectedVersion: 0, feedback: { comments: [comment], instruction: 'Focus' } }
    assert.equal((await request('save', save)).result.version, 1)
    assert.equal((await request('save', save)).error.code, 'conflict')
    const action = { revision: snapshot.revision, expectedVersion: 1, requestId: crypto.randomUUID() }
    const [first, second] = await Promise.all([request('revise', action), request('revise', action)])
    assert.deepEqual(first, second)
    assert.equal(wakes, 1)
    assert.equal(replay().view.queued, action.requestId)
    start()
    for (const message of (await boundary()).messages) session.append('user/message', message)
    assert.equal(replay().view.phase, 'revision_requested')
    assert.equal(await policy(), activePolicy)
    assert.match(await status(), /Plan mode is active/)
    assert.equal(replay().history[0].comments[0].body, 'clarify')
    const updated = await execute('plan_file_edit', { baseRevision: snapshot.revision, edits: [{ oldText: 'alpha', newText: 'delta' }] })
    assert.equal(updated.value.planId, planId)
    assert.ok((await execute('plan_file_submit', { revision: updated.value.revision })).concludesTurn)
    end()
    const fresh = (await request('snapshot')).result
    assert.equal(fresh.phase, 'pending_approval')
    assert.equal(fresh.comments.length, 0)
    await writeFile(fresh.path, '# External\nnew')
    const stale = await request('approve', { revision: fresh.revision, expectedVersion: fresh.version, requestId: crypto.randomUUID() })
    assert.equal(stale.error.code, 'stale')
    if (ptc) {
      const approval = { revision: stale.latest.revision, expectedVersion: fresh.version, requestId: crypto.randomUUID() }
      assert.equal((await request('approve', approval)).result.requestId, approval.requestId)
      assert.equal(await status(), PLAN_STATUS.executing)
    }
    start()
    const user = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Continue' }] }
    const accepted = await boundary([user])
    assert.ok(accepted.startsRequestSeries)
    assert.equal(accepted.messages.at(-1), user)
    const firstApprovalNotice = accepted.messages.filter(item => item.source.kind === 'meteo-plan')
    assert.equal(firstApprovalNotice.length, 1)
    assert.match(firstApprovalNotice[0].content[0].text, /Call `plan_file_read` first/)
    for (const message of accepted.messages) session.append('user/message', message)
    assert.equal(replay().view.phase, 'approved_executing')
    assert.equal(await status(), PLAN_STATUS.executing)
    await writeFile(fresh.path, '# After approval')
    assert.equal((await execute('plan_file_read', {})).value.content, '# External\nnew')
    end()
    assert.equal(replay().view.phase, 'execution_ended')
    assert.equal(await status(), PLAN_STATUS.inactive)
    assert.equal((await request('snapshot')).result.diverged, true)

    controller.set(agent, true)
    assert.equal(replay().view.planId, null)
    start()
    await boundary()
    let cycleId
    if (ptc) {
      const result = await program([
        "const first = await tools.plan_file_write({ content: '# Cycle\\r\\nalpha beta', expectedRevision: null })",
        "const second = await tools.plan_file_edit({ baseRevision: first.revision, edits: [{ oldText: 'beta', newText: 'gamma' }] })",
        "const third = await tools.plan_file_submit({ revision: second.revision })",
        'inspect({ written: first.revision, edited: second.revision, submitted: third.revision })',
      ].join('\n'))
      assert.ok(result.outer.concludesTurn, JSON.stringify(result.outer))
      const writes = result.nested.filter(item => item.name === 'plan_file_write')
      const edits = result.nested.filter(item => item.name === 'plan_file_edit')
      const submits = result.nested.filter(item => item.name === 'plan_file_submit')
      assert.equal(writes.length, 1)
      assert.equal(edits.length, 1)
      assert.equal(submits.length, 1)
      assert.ok(!writes[0].result.isError && !edits[0].result.isError && !submits[0].result.isError,
        JSON.stringify(result.nested))
      assert.ok(submits[0].result.concludesTurn)
      cycleId = writes[0].result.value.planId
    } else {
      const write = await execute('plan_file_write', { content: '# Cycle\r\nalpha beta', expectedRevision: null })
      assert.ok(!write.isError, JSON.stringify(write))
      const edit = await execute('plan_file_edit', { baseRevision: write.value.revision,
        edits: [{ oldText: 'beta', newText: 'gamma' }] })
      assert.ok(!edit.isError, JSON.stringify(edit))
      assert.equal(edit.value.planId, write.value.planId)
      const submit = await execute('plan_file_submit', { revision: edit.value.revision })
      assert.ok(submit.concludesTurn, JSON.stringify(submit))
      cycleId = write.value.planId
    }
    assert.notEqual(cycleId, planId)
    end()
    assert.equal(replay().view.phase, 'pending_approval')
    assert.equal(replay().view.planId, cycleId)
    const cycle = (await request('snapshot')).result
    assert.equal(cycle.content, '# Cycle\nalpha gamma')
    assert.equal(cycle.version, 0)
    const previous = (await request('snapshot', { planId })).result
    assert.equal(previous.phase, 'execution_ended')
    assert.equal(previous.content, '# External\nnew')
    assert.equal(previous.history.at(-1).decision, 'approve')
    assert.equal((await request('save', { ...save, planId })).error.code, 'expired')
    assert.equal((await request('approve', { ...action, planId })).error.code, 'expired')
    assert.equal((await request('snapshot', { planId: crypto.randomUUID() })).error.code, 'expired')

    const attachment = { role: 'user', source: { kind: 'user' }, content: [{ type: 'image', data: 'AA==' }] }
    const noticeOnly = { id: 'notice', role: 'user', source: { kind: 'plan-mode', form: 'notice', summary: 'switch' },
      content: [{ type: 'text', text: 'The user switched this session.' }] }
    const commandOnly = { id: 'command', role: 'user', source: { kind: 'command', form: 'notice', summary: 'cmd' },
      content: [{ type: 'text', text: '/compact' }] }
    const mixed = { id: 'mixed', role: 'user', source: { kind: 'user' },
      content: [{ type: 'text', text: '  Implement this  ' }, { type: 'image', data: 'AA==' }] }
    for (const message of [attachment, noticeOnly, commandOnly]) {
      const decision = await boundary([message])
      assert.equal(decision.messages.some(item => item.source.kind === 'meteo-plan'), false)
      assert.ok(decision.messages.includes(message))
    }
    const rejected = await boundary([mixed], { next: async () => ({ kind: 'reject' }) })
    assert.equal(rejected.kind, 'reject')
    const aborter = new AbortController()
    aborter.abort()
    const aborted = await boundary([mixed], { signal: aborter.signal })
    assert.ok(aborted.messages.includes(mixed))
    assert.equal(aborted.messages.some(item => item.source.kind === 'meteo-plan'), false)
    const mixedAccepted = await boundary([mixed])
    const mixedNotice = mixedAccepted.messages.find(item => item.source.kind === 'meteo-plan')
    assert.ok(mixedNotice)
    assert.match(mixedNotice.content[0].text, /matches the exact revision you submitted/)
    assert.doesNotMatch(mixedNotice.content[0].text, /Call `plan_file_read` first/)
    assert.ok(mixedAccepted.messages.indexOf(mixedNotice) < mixedAccepted.messages.indexOf(mixed))
    assert.equal(mixedAccepted.messages.at(-1), mixed)

    await rename(cycle.path, `${cycle.path}.bak`)
    try {
      const blocked = await boundary([mixed])
      assert.ok(blocked.messages.includes(mixed))
      assert.equal(blocked.messages.some(item => item.source.kind === 'meteo-plan'), false)
    } finally {
      await rename(`${cycle.path}.bak`, cycle.path)
    }

    const gammaStart = cycle.content.indexOf('gamma')
    const timestamp = new Date().toISOString()
    const item = { id: crypto.randomUUID(), ...anchorAt(cycle.content, gammaStart, gammaStart + 5),
      body: 'keep this', status: 'open', createdAt: timestamp, updatedAt: timestamp }
    const savedThread = await request('save', { revision: cycle.revision, expectedVersion: cycle.version,
      feedback: { comments: [item], instruction: 'follow' } })
    assert.equal(savedThread.result.version, 1)
    await writeFile(cycle.path, '# Cycle\nno old quote')
    const orphan = (await request('snapshot')).result
    assert.equal(orphan.comments.length, 1)
    assert.equal(orphan.comments[0].status, 'orphan')
    assert.equal(orphan.comments[0].quote, 'gamma')

    const wakesBeforeRace = wakes
    start()
    const plain = { id: 'plain', role: 'user', source: { kind: 'user' },
      content: [{ type: 'text', text: 'Proceed with implementation' }] }
    const raceAccepted = await boundary([plain])
    const approvalNotice = raceAccepted.messages.find(message => message.source.kind === 'meteo-plan')
    assert.ok(approvalNotice)
    assert.ok(raceAccepted.messages.indexOf(approvalNotice) < raceAccepted.messages.indexOf(plain))
    const packet = approvalNotice.source.decision
    assert.equal(approvalNotice.source.summary, 'Plan approved for execution (implicit)')
    assert.equal(packet.decision, 'approve')
    assert.equal(packet.implicit, true)
    assert.equal(packet.comments.length, 1)
    assert.equal(packet.comments[0].status, 'orphan')
    assert.equal(packet.comments[0].quote, 'gamma')
    assert.equal(packet.instruction, 'follow')
    const renderedNotice = approvalNotice.content[0].text
    assert.throws(() => JSON.parse(renderedNotice))
    assert.match(renderedNotice, /^\[Plan Review: Approved \(Implicit\)\]/)
    assert.match(renderedNotice, /Call `plan_file_read` first/)
    assert.match(renderedNotice, /\[anchor lost\]\n<plan-quote>\ngamma\n<\/plan-quote>\nComment: keep this/)
    assert.match(renderedNotice, /Overall feedback:\nfollow/)
    assert.ok(!renderedNotice.includes(packet.requestId))
    assert.ok(!renderedNotice.includes(packet.planId))
    const raced = await request('approve', { revision: orphan.revision, expectedVersion: orphan.version,
      requestId: crypto.randomUUID() })
    assert.equal(raced.error.code, 'busy')
    assert.equal(wakes, wakesBeforeRace)
    assert.equal(replay().queue, null)
    for (const message of raceAccepted.messages) session.append('user/message', message)
    assert.equal(replay().view.phase, 'approved_executing')
    assert.equal(await status(), PLAN_STATUS.executing)
    assert.equal(replay().history.at(-1).comments[0].status, 'orphan')
    end()
    assert.equal(replay().view.phase, 'execution_ended')
    assert.equal(await status(), PLAN_STATUS.inactive)
    assert.equal(wakes, wakesBeforeRace)

    controller.set(agent, true)
    assert.equal(replay().view.planId, null)
    start()
    await boundary()
    const failureWrite = await execute('plan_file_write', { content: '# Retry\nbody', expectedRevision: null })
    assert.ok(!failureWrite.isError, JSON.stringify(failureWrite))
    const failureSubmit = await execute('plan_file_submit', { revision: failureWrite.value.revision })
    assert.ok(failureSubmit.concludesTurn, JSON.stringify(failureSubmit))
    end()
    assert.equal(replay().view.phase, 'pending_approval')
    const retrySnapshot = (await request('snapshot')).result
    failSteer = true
    const failedRevise = await request('revise', { revision: retrySnapshot.revision,
      expectedVersion: retrySnapshot.version, requestId: crypto.randomUUID() })
    failSteer = false
    assert.equal(failedRevise.error.code, 'unavailable')
    assert.equal(controller.get(agent).active, false)
    assert.equal(replay().view.phase, 'withdrawn')
    assert.equal(replay().queue, null)
    assert.equal(replay().view.queued, null)
    assert.equal(await readFile(retrySnapshot.path, 'utf8'), '# Retry\nbody')
    controller.set(agent, true)
    await plugin.dispose()
    assert.ok(registered('exit_plan_mode'))
    assert.equal((await request('snapshot', { planId: retrySnapshot.planId })).error.code, 'expired')
    await scoped.dispose()
    await preset.dispose()
    console.log(presetName, 'native, file tools, exit retry, HTTP review, replay and pin passed')
  } finally {
    await ctx.fiber.dispose()
  }
}

const temp = path.resolve('.local/temp')
await mkdir(temp, { recursive: true })
const home = await mkdtemp(path.join(temp, 'plan-smoke-'))
process.env.DSH_HOME = home
try {
  for (const preset of ['standard', 'cordis', 'ptc']) await run(preset)
} finally {
  if (path.dirname(home) === temp) await rm(home, { recursive: true, force: true })
}
