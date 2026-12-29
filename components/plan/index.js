import Schema from '@deepseek-ai/schemastery'
import { scopeChainOf, scopeOf } from '@deepseek-ai/dsh-scope'
import { createActions } from './actions.js'
import { copyInheritedPlan, withPlanLock } from './artifacts.js'
import { PLAN_BRIDGE_SERVICE } from './bridge.js'
import { projection } from './projection.js'
import { planning } from './prompt.js'
import { installTools } from './tools.js'

export const name = 'meteo-plan'
export const inject = ['planMode', 'tools', 'agents', 'sessionProjections', 'systemPrompt']
export const Config = Schema.object({ mode: Schema.union(['native', 'enhanced']).default('native') })

export async function apply(ctx, config) {
  if (config.mode !== 'enhanced') return
  const handle = await ctx.sessionProjections.register(projection)
  const stateOf = agent => handle.stateOf(agent.session)
  const actions = createActions(ctx, stateOf)
  const refresh = installTools(ctx, stateOf)
  const preset = scopeOf(ctx)
  const bound = new Map()

  function unbind(agent) {
    const dispose = bound.get(agent)
    if (!dispose) return
    dispose()
    bound.delete(agent)
  }

  function exit(agent) {
    try {
      actions.exitAtIdle(agent)
    } catch (error) {
      ctx.logger.warn('Plan mode exit pending: %s', error.message)
    }
  }

  async function bind(agent) {
    if (agent.session.header.origin === 'subagent' || !scopeChainOf(agent).includes(preset)) {
      unbind(agent)
      return
    }
    if (bound.has(agent)) return
    const releaseTools = agent.ctx.get('tools').restrict({ deny: ['exit_plan_mode'] })
    const releaseBridge = ctx.get(PLAN_BRIDGE_SERVICE)?.register(agent, actions)
    bound.set(agent, () => {
      releaseBridge?.()
      releaseTools()
    })
    refresh(agent)
    if (agent.session.inheritedEventCount) {
      try {
        await withPlanLock(agent.id, () => copyInheritedPlan(agent.session, stateOf(agent)))
      } catch (error) {
        ctx.logger.warn('Plan fork copy failed: %s', error.message)
      }
    }
    exit(agent)
  }

  function bindSafely(agent) {
    void bind(agent).catch(error => ctx.logger.warn('Plan binding failed: %s', error.message))
  }

  const policyOrder = ctx.systemPrompt.getSectionOrder('PLAN_POLICY')
  ctx.systemPrompt.section({
    name: 'plan:policy',
    order: policyOrder,
    interpolate: false,
    retirement: 'Plan mode rules no longer apply.',
    text({ agent }) {
      if (!agent || agent.session.header.origin === 'subagent') return ''
      const { active, pending } = ctx.planMode.get(agent)
      const { entered } = stateOf(agent)
      return entered || (pending ?? active) ? planning : ''
    },
  })
  ctx.systemPrompt.section({
    name: 'plan:status',
    order: policyOrder + 1,
    interpolate: false,
    retirement: 'Plan mode is inactive.',
    replacement: '',
    text({ agent }) {
      if (!agent || agent.session.header.origin === 'subagent') return ''
      const { active, pending } = ctx.planMode.get(agent)
      const { entered, view } = stateOf(agent)
      const effective = pending ?? active
      if (!entered && !effective) return ''
      if (effective && (view.submitted || view.exitReady)) {
        return 'A plan has been submitted and is waiting to leave plan mode. Do not modify the workspace or edit the plan until the user reviews or leaves plan mode.'
      }
      return effective
        ? 'Plan mode is active. Follow the plan-mode instructions.'
        : 'Plan mode is inactive. The plan-mode instructions no longer apply.'
    },
  })
  ctx.on('agent/pre-step', actions.preStep)
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle' && bound.has(agent)) exit(agent)
  })
  ctx.on('agent/created', ({ agent }) => bindSafely(agent))
  ctx.on('agent/disposed', ({ agent }) => unbind(agent))
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'agent-preset/selected') return
    const agent = ctx.agents.get(session.id)
    if (agent) bindSafely(agent)
  })
  ctx.effect(() => () => {
    for (const agent of bound.keys()) unbind(agent)
  })
  for (const agent of ctx.agents.list()) {
    await bind(agent).catch(error => ctx.logger.warn('Plan binding failed: %s', error.message))
  }
}
