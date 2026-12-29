import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { AgentToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { applyEdits, checkRevision, createPlan, planFiles, PlanError, readPin, readPlan, requirePlan, withPlanLock, writePlan } from './artifacts.js'
import { initializeComments } from './comments.js'
import { isDraft, pinned } from './projection.js'
import { PLAN_PHASES, PLAN_TOOLS } from './protocol.js'

const text = { type: 'string', required: true }
const stringField = description => ({ type: 'string', required: true, description })
const definitions = {
  [PLAN_TOOLS.read]: {
    description: 'Read the Host-managed plan file and its current SHA-256 revision (latest disk draft during planning/revision, or the immutable pinned snapshot during execution). Takes no path.',
    parameters: {},
  },
  [PLAN_TOOLS.write]: {
    description: 'Create or wholesale-replace the Host-managed plan file (UTF-8, up to 256 KiB; must start on line 1 with # <Title> and no frontmatter). Call sequentially, never concurrently.',
    parameters: {
      content: stringField('Complete Markdown plan starting on line 1 with # <Title>.'),
      expectedRevision: {
        required: true,
        oneOf: [{ type: 'null' }, { type: 'string' }],
        description: 'null only when creating a new plan cycle; otherwise the latest revision from plan_file_read/write/edit.',
      },
    },
  },
  [PLAN_TOOLS.edit]: {
    description: 'Apply one or more non-overlapping exact replacements atomically to the Host-managed plan file. Preferred for revisions to preserve unrelated user edits. Batch edits in one call; never call concurrently.',
    parameters: {
      baseRevision: stringField('Latest SHA-256 revision from plan_file_read/write/edit.'),
      edits: {
        type: 'array',
        required: true,
        description: 'Non-overlapping exact replacements applied atomically against baseRevision.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            oldText: stringField('Exact text occurring once in baseRevision.'),
            newText: stringField('Replacement text (empty string deletes oldText).'),
          },
        },
      },
    },
  },
  [PLAN_TOOLS.submit]: {
    description: 'Seal the current disk revision (starting with # <Title>) for user review and end this turn immediately without approval. Native mode: only and final tool call. PTC: final tool call before exiting cleanly.',
    parameters: {
      revision: stringField('Latest SHA-256 revision matching the current plan file.'),
    },
  },
}

export function installTools(ctx, stateOf) {
  const registry = new AgentToolRegistry()
  const sealed = new WeakSet()
  const creating = new WeakMap()
  const readOnly = [PLAN_TOOLS.read]
  const all = Object.keys(definitions)

  function refresh(agent) {
    const { view } = stateOf(agent)
    const mode = ctx.planMode.get(agent)
    if ((mode.pending ?? mode.active) && !view.submitted) {
      registry.set(agent, all)
    } else {
      // DSH captures the tool set before pre-step admits an implicit approval.
      registry.set(agent, view.phase === PLAN_PHASES.pendingApproval || pinned(view) ? readOnly : [])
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
      if (name === PLAN_TOOLS.read) {
        if (!planId) throw new PlanError('missing', 'No plan exists yet for this cycle. Create one with plan_file_write using expectedRevision: null.')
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
        if (name !== PLAN_TOOLS.write || args.expectedRevision !== null) {
          throw new PlanError('missing', 'No plan exists yet. Create one first with plan_file_write using expectedRevision: null.')
        }
        files = planFiles(agent.id, randomUUID())
        doc = await createPlan(files, args.content, initializeComments)
        creating.set(agent, files.planId)
      } else {
        files = planFiles(agent.id, planId)
        const base = await readPlan(files)
        assertDraft(agent, signal)
        if (name === PLAN_TOOLS.submit) {
          checkRevision(base, args.revision)
          requirePlan(base)
          doc = base
          sealed.add(agent)
          signal.throwIfAborted()
        } else if (name === PLAN_TOOLS.edit) {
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
    const reading = name === PLAN_TOOLS.read
    const properties = { planId: text, title: text, revision: text, ...(reading ? { content: text } : { sessionId: text }) }
    const tool = defineTool({
      name,
      host: 'independent',
      ...definition,
      output: {
        schema: { type: 'object', additionalProperties: false, properties },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
        ...(!reading && { presentationMeta: (_args, value) => ({ meteoPlanFile: { operation: name, ...value } }) }),
      },
      async execute(args, exec) {
        const result = await run(name, args, exec)
        if (name === PLAN_TOOLS.submit) exec.concludeTurn()
        return result
      },
    })
    ctx.effect(() => registry.register(tool))
  }
  ctx.tools.include(registry)
  ctx.tools.guard(({ agent }) => {
    if (sealed.has(agent)) return 'Plan already submitted. Do not call further tools in this step.'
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
