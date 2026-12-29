import { randomUUID } from 'node:crypto'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { PlanError, checkRevision, copyInheritedPlan, isValidPlan, pinPlan, planFiles, readPin, readPlan, requirePlan, withPlanLock } from './artifacts.js'
import { readComments, saveComments } from './comments.js'
import { createDecisionRecord, renderDecisionNotice } from './prompt.js'
import { DECISION_SOURCE, PLAN_PHASES, planById } from './protocol.js'
import { pinned } from './projection.js'

function notice(decision, doc, feedback, requestId, implicit, options) {
  const record = createDecisionRecord(decision, doc, feedback, requestId, implicit)
  const summary = decision === 'approve'
    ? (implicit ? 'Plan approved for execution (implicit)' : 'Plan approved for execution')
    : 'Plan revision requested'
  return createUserMessage({
    source: { kind: DECISION_SOURCE, form: 'notice', summary, decision: record },
    content: [{ type: 'text', text: renderDecisionNotice(record, options) }],
  })
}

function pending(state) {
  return state.view.phase === PLAN_PHASES.pendingApproval && !state.active && !state.queue
}

async function reviewFile(session, state, planId) {
  const view = planById(state.view, planId)
  if (!view) throw new PlanError('expired', 'Plan does not belong to this session')
  const isCurrent = state.view.planId === planId
  const { owner, history } = isCurrent ? state : state.previousReviews[planId]
  if (!isCurrent) await copyInheritedPlan(session, { owner, view })
  return { files: planFiles(session.id, planId), view, history }
}

async function snapshot(session, state, planId) {
  const { files, view, history } = await reviewFile(session, state, planId)
  let doc
  let diverged = false
  if (pinned(view)) {
    doc = await readPin(files, view.revision)
    try {
      diverged = (await readPlan(files)).revision !== doc.revision
    } catch {
      diverged = true
    }
  } else {
    doc = await readPlan(files)
  }
  const last = history.at(-1)
  const feedback = pinned(view) || view.phase === PLAN_PHASES.revisionRequested
    ? last
    : await readComments(files, doc, last?.version ?? -1)
  const { version, comments, instruction } = feedback
  const { phase, queued, submitted, exitReady, turn } = view
  return {
    planId,
    phase,
    queued,
    submitted,
    exitReady,
    turn,
    ...doc,
    path: files.path,
    diverged,
    history,
    version,
    comments,
    instruction,
    valid: isValidPlan(doc),
  }
}

export function createActions(ctx, stateOf) {
  function exitAtIdle(agent) {
    if (agent.status !== 'idle' || !stateOf(agent).view.exitReady) return
    ctx.planMode.set(agent, false)
  }

  function dispatch(agent, request) {
    return withPlanLock(agent.id, async () => {
      if (ctx.agents.get(agent.id) !== agent) throw new PlanError('expired', 'Session closed')
      const state = stateOf(agent)
      if (request.action === 'fileInfo') {
        const { files, view } = await reviewFile(agent.session, state, request.planId)
        if (!pinned(view) && view.phase !== PLAN_PHASES.pendingApproval) {
          throw new PlanError('expired', 'Plan is not available for review')
        }
        return { path: files.path }
      }
      if (request.action === 'snapshot') {
        const doc = await snapshot(agent.session, state, request.planId)
        const known = request.known
        if (known && !doc.diverged && !doc.exitReady && doc.revision === known.revision && doc.version === known.version
            && doc.phase === known.phase && doc.queued === known.queued) return null
        return doc
      }
      const { view, history, queue } = state
      if (view.planId !== request.planId) throw new PlanError('expired', 'Plan is no longer current')
      if (request.action === 'retryExit') {
        exitAtIdle(agent)
        return snapshot(agent.session, stateOf(agent), request.planId)
      }
      if (request.requestId) {
        const accepted = history.find(item => item.requestId === request.requestId) ?? queue
        if (accepted?.requestId === request.requestId && accepted.decision === request.action) {
          return { requestId: accepted.requestId }
        }
      }
      if (!pending(state) || agent.status !== 'idle') throw new PlanError('busy', 'Review is no longer idle')
      const files = planFiles(agent.id, view.planId)
      const doc = await readPlan(files)
      checkRevision(doc, request.revision)
      const feedback = await readComments(files, doc, history.at(-1)?.version ?? -1)
      if (feedback.version !== request.expectedVersion) throw new PlanError('conflict', 'Feedback changed')
      if (!pending(stateOf(agent)) || agent.status !== 'idle' || ctx.agents.get(agent.id) !== agent) {
        throw new PlanError('busy', 'Session changed during review')
      }
      if (request.action === 'save') {
        return saveComments(files, doc, feedback, request.feedback)
      }
      requirePlan(doc)
      if (feedback.comments.some(item => item.status === 'orphan')) throw new PlanError('orphan', 'Resolve orphaned comments')
      if (request.action === 'approve') await pinPlan(files, doc)
      const externallyModified = doc.revision !== view.revision
      const message = notice(request.action, doc, feedback, request.requestId, false, { externallyModified })
      checkRevision(await readPlan(files), request.revision)
      if (!pending(stateOf(agent)) || agent.status !== 'idle' || ctx.agents.get(agent.id) !== agent) {
        throw new PlanError('busy', 'Session changed during review')
      }
      if (request.action === 'revise') ctx.planMode.set(agent, true)
      try {
        agent.steer(message)
      } catch (error) {
        if (request.action === 'revise' && !stateOf(agent).queue) ctx.planMode.set(agent, false)
        throw error
      }
      return { requestId: request.requestId }
    })
  }

  async function preStep({ agent, signal }, next) {
    const decision = await next()
    if (signal.aborted || decision.kind === 'reject' || ctx.agents.get(agent.id) !== agent || !pending(stateOf(agent))) return decision
    if (ctx.planMode.get(agent).pending === true) return decision
    const index = decision.messages.findIndex(message => message.source.kind === 'user'
      && message.content.some(block => block.type === 'text' && block.text.trim()))
    if (index < 0) return decision
    return withPlanLock(agent.id, async () => {
      const state = stateOf(agent)
      if (!pending(state) || signal.aborted || ctx.agents.get(agent.id) !== agent) return decision
      const files = planFiles(agent.id, state.view.planId)
      let message
      try {
        const doc = await readPlan(files)
        requirePlan(doc)
        const feedback = await readComments(files, doc, state.history.at(-1)?.version ?? -1)
        if (signal.aborted || !pending(stateOf(agent)) || ctx.agents.get(agent.id) !== agent) return decision
        await pinPlan(files, doc)
        const externallyModified = doc.revision !== state.view.revision
        message = notice('approve', doc, feedback, randomUUID(), true, { externallyModified })
      } catch (error) {
        ctx.logger.warn('Implicit plan approval blocked: %s', error.message)
        return decision
      }
      if (signal.aborted || !pending(stateOf(agent)) || ctx.agents.get(agent.id) !== agent
          || ctx.planMode.get(agent).pending === true) return decision
      const messages = [...decision.messages]
      messages.splice(index, 0, message)
      return { ...decision, messages }
    })
  }
  return { dispatch, preStep, exitAtIdle }
}
