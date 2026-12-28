import Schema from '@deepseek-ai/schemastery'
import { PlanModeController } from '@deepseek-ai/dsh-plan-mode'
import { AgentToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { projection } from './projection.js'
import { installReview } from './review.js'

export const name = 'meteo-plan'
export const inject = ['planMode', 'tools', 'userQuestions', 'agents', 'sessionProjections']
export const Config = Schema.object({
  mode: Schema.union(['native', 'enhanced']).default('native'),
  toolPolicy: Schema.union(['prompt', 'restricted']).default('prompt'),
  approveWithComments: Schema.boolean().default(false),
})

export async function apply(ctx, config) {
  if (config.toolPolicy === 'restricted') {
    throw new Error('Plan: restricted policy is not available / 未验证强制只读，无法启用 restricted')
  }
  const handle = await ctx.sessionProjections.register(projection)
  if (config.mode !== 'enhanced') return
  // rc.1 exposes no owner on ToolDefinition. Read the controller's registry only for identity;
  // an Agent-local registration can shadow the preset with an identical name and schema.
  const nativeTools = ctx.planMode.exitTool
  if (!(ctx.planMode instanceof PlanModeController) || !(nativeTools instanceof AgentToolRegistry)) {
    ctx.logger.warn('Plan: unknown controller; keeping native review / 控制器身份未知，保留原生审阅')
    return
  }
  if (config.approveWithComments) {
    ctx.logger.warn('Plan: feedback requires revision before approval / 带意见批准不可用，请先修订再批准')
  }
  installReview(ctx, handle, nativeTools)
}
