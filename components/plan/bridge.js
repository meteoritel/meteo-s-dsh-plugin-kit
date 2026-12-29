import { Service } from '@deepseek-ai/cordis'

export const PLAN_BRIDGE_SERVICE = 'meteoPlanBridge'

export class PlanActionBridge extends Service {
  constructor(ctx) {
    super(ctx, PLAN_BRIDGE_SERVICE, true)
    this.handlers = new WeakMap()
  }

  register(agent, actions) {
    this.handlers.set(agent, actions)
    return () => {
      if (this.handlers.get(agent) === actions) this.handlers.delete(agent)
    }
  }

  get(agent) {
    return this.handlers.get(agent)
  }
}
