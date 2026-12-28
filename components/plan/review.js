import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { UserQuestionError } from '@deepseek-ai/dsh-user-questions'
import { ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import { buildEnhancedPlanGuidance, ENHANCED_PLAN_RETIREMENT, ENHANCED_PLAN_SECTION_NAME } from './prompt.js'
import { decodeAnswer, digest, FEEDBACK_SOURCE_KIND, feedbackSummary, feedbackText, isPlanQuestion, normalizePlan, RECEIPT_PREFIX, reviewQuestions } from './protocol.js'

const EXIT = 'exit_plan_mode'

function corroborates(result, outcome) {
  if (outcome === 'revision') return result.isError && result.error.info?.code === 'PLAN_REVISION_REQUESTED'
  if (outcome === 'dismissed') return !result.isError && result.value?.approved === false
  return outcome === 'approved' && !result.isError && result.value?.approved === true
}

export function installReview(ctx, handle, nativeTools, { approveWithComments = true } = {}) {
  const dispatch = new AsyncLocalStorage()
  const pending = new Map()
  const attempts = new WeakMap()
  const results = new Map()
  const exits = new Map()
  const programs = new Map()
  const lifetime = new AbortController()
  const read = agent => handle.stateOf(agent.session)
  const guidance = buildEnhancedPlanGuidance({ approveWithComments })

  ctx.systemPrompt.section({
    name: ENHANCED_PLAN_SECTION_NAME,
    order: ctx.systemPrompt.getSectionOrder('PLAN_POLICY') + 5,
    interpolate: false,
    retirement: ENHANCED_PLAN_RETIREMENT,
    text(context) {
      const agent = context.agent
      if (!agent || agent.session.header.origin === 'subagent') return ''
      const mode = ctx.planMode.get(agent)
      const state = read(agent)
      return state.entered || mode.active || mode.pending === true ? guidance : ''
    },
  })

  function registered({ agent, definition, toolStep }) {
    return toolStep instanceof ToolStep && toolStep.agent === agent && definition?.name === EXIT && !definition.origin &&
      nativeTools.get(EXIT, agent) === definition && ctx.tools.getRegistration(EXIT, agent) === definition
  }

  function live(scope) {
    const { agent, epoch, turn, exec } = scope
    if (lifetime.signal.aborted || pending.get(agent) !== scope || ctx.agents.get(agent.id) !== agent ||
        scope.abort.signal.aborted || exec.signal.aborted || !registered(exec)) return false
    const { active, pending: target } = ctx.planMode.get(agent)
    const state = read(agent)
    return active && target !== false && state.epoch === epoch && state.turn === turn &&
      state.view.reviews.some(row => row.seq === scope.seq && row.outcome === 'submitted')
  }

  function requireLive(scope, signal) {
    if (signal.aborted || !live(scope)) throw new Error('Review expired; submit a new plan / 审阅已失效，请重新提交计划')
  }

  function revoke(agent) {
    pending.get(agent)?.abort.abort()
    const exit = exits.get(agent)
    exits.delete(agent)
    if (!exit || read(agent).epoch !== exit.epoch) return
    const mode = ctx.planMode.get(agent)
    if (mode.active && mode.pending === false) ctx.planMode.set(agent, true)
  }

  ctx.effect(() => () => {
    lifetime.abort()
    for (const agent of exits.keys()) revoke(agent)
    results.clear()
    programs.clear()
  })
  ctx.on('agent/disposed', ({ agent }) => revoke(agent))
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'agent-preset/selected' && event.type !== 'turn/end' &&
        !(event.type === 'command/run' && event.data.name === 'plan')) return
    const agent = ctx.agents.get(session.id)
    if (agent?.session === session) revoke(agent)
  })

  ctx.on('tools/execute', async (exec, next) => {
    const { agent, token, callId, rootCallId, parent } = exec
    if (exec.name === EXIT && attempts.get(agent)?.has(callId)) throw new Error('Plan review already attempted')
    if (!agent || ctx.agents.get(agent.id) !== agent || agent.session.header.origin === 'subagent') return next()
    if (exec.name === 'run_code' && !parent && exec.toolStep?.declares(exec.definition)) {
      programs.set(token, exec)
      try { return await next() } finally { programs.delete(token) }
    }
    if (exec.name !== EXIT) return next()
    if (!registered(exec)) return next()
    const state = read(agent)
    const row = state.view.reviews.find(item => item.ref.callId === callId)
    if (!row || state.turn === null) return next()
    if (row.outcome !== 'submitted') throw new Error('Ambiguous or settled plan review')
    const call = state.calls.find(item => item.seq === row.seq)
    const plan = exec.arguments.plan
    if (typeof plan !== 'string' || call.rawDigest !== digest(plan) || state.turn !== call.turn) return next()
    if (parent) {
      const program = programs.get(parent.token)
      if (state.preset !== 'ptc' || program?.agent !== agent || program.callId !== row.parentCallId ||
          rootCallId !== row.rootCallId || rootCallId !== program.callId || program.toolStep !== exec.toolStep) return next()
    } else if (!['standard', 'cordis'].includes(state.preset) || row.rootCallId || rootCallId !== callId ||
        !exec.toolStep.declares(exec.definition)) return next()
    if (pending.has(agent) || exits.has(agent)) throw new Error('Plan review already pending')
    const scope = {
      exec, agent, plan, ref: row.ref, seq: row.seq, turn: state.turn, epoch: state.epoch,
      source: normalizePlan(plan), requestId: 'r.' + randomUUID(), abort: new AbortController(), claimed: false,
    }
    if (!attempts.has(agent)) attempts.set(agent, new Set())
    attempts.get(agent).add(callId)
    pending.set(agent, scope)
    try {
      return await dispatch.run(scope, next)
    } finally {
      pending.delete(agent)
      if (scope.receipt && !lifetime.signal.aborted) results.set(token, scope.receipt)
    }
  })

  ctx.on('user-questions/request', async (request, next) => {
    const scope = dispatch.getStore()
    const [question] = request.questions
    if (request.questions.length !== 1 || question.id !== 'plan-review' || question.intent?.kind !== 'plan-review') return next()
    if (scope && !request.agent && scope.ref.callId === question.intent.callId) throw new Error('Review agent missing')
    if (!scope || request.agent !== scope.agent) {
      if (attempts.get(request.agent)?.has(question.intent.callId)) throw new Error('Review dispatch context lost')
      return next()
    }
    const { agent, ref, requestId } = scope
    if (scope.claimed || request.wait || request.timeout || !request.signal || !isPlanQuestion(question) ||
        question.detail !== scope.plan || question.intent.callId !== ref.callId) throw new Error('Mismatched plan review')
    scope.claimed = true
    const signal = AbortSignal.any([request.signal, scope.abort.signal, lifetime.signal])
    requireLive(scope, signal)
    let reply
    try {
      reply = await ctx.userQuestions.ask({ agent, signal, questions: reviewQuestions(question, requestId) })
    } catch (error) {
      if (error instanceof UserQuestionError && error.code === 'ASK_CANCELLED' && !signal.aborted && live(scope)) {
        scope.receipt = { requestId, ref, outcome: 'dismissed' }
      }
      throw error
    }
    requireLive(scope, signal)
    const { answer, outcome, batch } = decodeAnswer(reply, scope)
    if (outcome === 'approved' && batch && !approveWithComments) {
      throw new Error('Approval with comments is disabled / 带备注批准已禁用')
    }
    const receipt = { requestId, ref, outcome }
    if (batch) {
      if (read(agent).batches.includes(batch.batchId)) throw new Error('Duplicate feedback batch')
      const text = feedbackText(batch)
      const message = createUserMessage({
        source: { kind: FEEDBACK_SOURCE_KIND, form: 'notice', summary: feedbackSummary(batch) },
        content: [{ type: 'text', text }],
      })
      agent.inject(message)
      const queued = read(agent).view.reviews.find(item => item.seq === scope.seq)
      const feedbackDigest = digest(text)
      if (!queued?.queued || queued.messageId !== message.id || queued.feedbackDigest !== feedbackDigest ||
          queued.requestId !== requestId || queued.batchId !== batch.batchId) throw new Error('Feedback queue write not confirmed')
      Object.assign(receipt, { decision: batch.decision, batchId: batch.batchId, messageId: message.id, feedbackDigest })
    }
    requireLive(scope, signal)
    scope.receipt = receipt
    if (outcome === 'approved') exits.set(agent, scope)
    return answer
  }, { prepend: true })

  ctx.on('tools/post-execute', async (exec, result, next) => {
    const receipt = results.get(exec.token)
    if (!receipt) return next()
    const decision = await next()
    if (decision.kind !== 'accept' || Object.hasOwn(decision, 'value') || Object.hasOwn(decision, 'content') ||
        exec.signal.aborted || !corroborates(result, receipt.outcome)) return decision
    const block = { type: 'text', text: RECEIPT_PREFIX + JSON.stringify(receipt) }
    return { ...decision, content: [...result.content, block] }
  }, { prepend: true })
  ctx.on('tools/result', (exec, result) => {
    results.delete(exec.token)
    const exit = exits.get(exec.agent)
    if (exit && result.isError && (exit.exec.token === exec.token || exit.exec.parent?.token === exec.token)) revoke(exec.agent)
  })

  // Unwind before the native controller commits its silent exit, then verify the actual append outside it.
  ctx.on('agent/pre-step', async ({ agent, turn, signal }, next) => {
    const decision = await next()
    const exit = exits.get(agent)
    if (!exit || decision.kind === 'reject') return decision
    const state = read(agent)
    const row = state.view.reviews.find(item => item.seq === exit.seq)
    if (state.epoch !== exit.epoch) {
      exits.delete(agent)
      return decision
    }
    if (signal.aborted || exit.exec.signal.aborted || state.turn !== turn || exit.turn !== turn ||
        ctx.agents.get(agent.id) !== agent || row?.requestId !== exit.requestId || row.outcome !== 'approved' ||
        row.outerPending || ctx.planMode.get(agent).pending !== false) {
      revoke(agent)
      return { kind: 'reject' }
    }
    return decision
  })
  ctx.on('agent/pre-step', async ({ agent }, next) => {
    const exit = exits.get(agent)
    const decision = await next()
    if (!exit || exits.get(agent) !== exit || decision.kind === 'reject') return decision
    if (ctx.planMode.get(agent).active) return { kind: 'reject' }
    exits.delete(agent)
    return decision
  }, { prepend: true })
}
