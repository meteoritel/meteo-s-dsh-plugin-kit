import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { AgentToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { applyEdits, checkRevision, createPlan, planFiles, PlanError, readPin, readPlan, requirePlan, withPlanLock, writePlan } from './artifacts.js'
import { initializeComments } from './comments.js'
import { isDraft, pinned } from './projection.js'

const text = { type: 'string', required: true }
const definitions = {
  plan_file_read: {
    description: 'Read the current draft or the immutable approved plan, with its revision.', parameters: {},
  },
  plan_file_write: {
    description: 'Create or fully replace the current plan (UTF-8, up to 256 KiB). Do not edit concurrently.',
    parameters: { content: text, expectedRevision: { required: true, oneOf: [{ type: 'null' }, { type: 'string' }],
      description: 'null only for creation; otherwise the latest revision.' } },
  },
  plan_file_edit: {
    description: 'Apply non-overlapping replacements atomically. Each oldText must occur exactly once in the base plan.',
    parameters: { baseRevision: text, edits: { type: 'array', required: true,
      items: { type: 'object', additionalProperties: false, properties: { oldText: text, newText: text } } } },
  },
  plan_file_submit: {
    description: 'Submit a complete Markdown plan starting with # Title. Ends this turn without approval. Call last.',
    parameters: { revision: text },
  },
}

export function installTools(ctx, stateOf) {
  const registry = new AgentToolRegistry()
  const sealed = new WeakSet()
  const creating = new WeakMap()
  const readOnly = ['plan_file_read']
  const all = Object.keys(definitions)

  function refresh(agent) {
    const { view } = stateOf(agent)
    const mode = ctx.planMode.get(agent)
    if ((mode.pending ?? mode.active) && !view.submitted) {
      registry.set(agent, all)
    } else {
      // DSH captures the tool set before pre-step admits an implicit approval.
      registry.set(agent, view.phase === 'pending_approval' || pinned(view) ? readOnly : [])
    }
  }

  function assertDraft(agent, signal) {
    signal.throwIfAborted()
    const { view, active } = stateOf(agent)
    if (!active || !isDraft(view) || sealed.has(agent) || ctx.planMode.get(agent).pending === false) {
      throw new PlanError('phase', 'Plan is not open for editing')
    }
  }

  async function run(name, args, { agent, signal }) {
    if (!agent || agent.session.header.origin === 'subagent') throw new PlanError('session', 'Root session required')
    return withPlanLock(agent.id, async () => {
      signal.throwIfAborted()
      const { view } = stateOf(agent)
      const planId = view.planId ?? creating.get(agent)
      let doc
      let files
      if (name === 'plan_file_read') {
        if (!planId) throw new PlanError('missing', 'No plan. Create one with expectedRevision: null.')
        files = planFiles(agent.id, planId)
        if (pinned(view)) doc = await readPin(files, view.revision)
        else {
          assertDraft(agent, signal)
          doc = await readPlan(files)
        }
        return { planId, ...doc }
      }

      assertDraft(agent, signal)
      if (!planId) {
        if (name !== 'plan_file_write' || args.expectedRevision !== null) throw new PlanError('missing', 'Create a plan first')
        files = planFiles(agent.id, randomUUID())
        doc = await createPlan(files, args.content, initializeComments)
        creating.set(agent, files.planId)
      } else {
        files = planFiles(agent.id, planId)
        const base = await readPlan(files)
        assertDraft(agent, signal)
        if (name === 'plan_file_submit') {
          checkRevision(base, args.revision)
          requirePlan(base)
          doc = base
          sealed.add(agent)
          signal.throwIfAborted()
        } else if (name === 'plan_file_edit') {
          checkRevision(base, args.baseRevision)
          if (!args.edits.length) throw new PlanError('empty', 'Supply at least one edit')
          doc = await writePlan(files, applyEdits(base.content, args.edits), base.revision)
        } else {
          checkRevision(base, args.expectedRevision)
          doc = await writePlan(files, args.content, base.revision)
        }
      }
      const result = { sessionId: agent.id, planId: files.planId, revision: doc.revision, title: doc.title }
      if (doc.metadataError) ctx.logger.warn('Plan metadata cache: %s', doc.metadataError)
      return result
    })
  }

  for (const [name, definition] of Object.entries(definitions)) {
    const reading = name === 'plan_file_read'
    const properties = { planId: text, title: text, revision: text, ...reading ? { content: text } : { sessionId: text } }
    const tool = defineTool({
      name, host: 'independent', ...definition,
      output: {
        schema: { type: 'object', additionalProperties: false, properties },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
        ...!reading && { presentationMeta: (_args, value) => ({ meteoPlanFile: { operation: name, ...value } }) },
      },
      async execute(args, exec) {
        const result = await run(name, args, exec)
        if (name === 'plan_file_submit') exec.concludeTurn()
        return result
      },
    })
    ctx.effect(() => registry.register(tool))
  }
  ctx.tools.include(registry)
  ctx.tools.guard(({ agent }) => {
    if (sealed.has(agent)) return 'Plan submitted. No further calls are permitted in this step.'
  })
  ctx.on('session/event', (session, event) => {
    if (!['plan/mode', 'turn/end', 'command/done', 'step/end', 'user/message'].includes(event.type)) return
    const agent = ctx.agents.get(session.id)
    if (!agent || agent.session !== session || session.header.origin === 'subagent') return
    if (event.type === 'step/end' || event.type === 'turn/end') sealed.delete(agent)
    if (event.type === 'plan/mode' || stateOf(agent).view.planId) creating.delete(agent)
    refresh(agent)
  })
  return refresh
}
