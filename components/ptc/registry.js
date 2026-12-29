import { apply as applyPtc } from '@deepseek-ai/dsh-tool-registry-ptc'
import { withSessionPermissions } from './run-code.js'

export { Config, inject } from '@deepseek-ai/dsh-tool-registry-ptc'
export const name = 'meteo-ptc-registry'

export function apply(ctx, config) {
  return applyPtc(ctx.extend({ tools: withSessionPermissions(ctx) }), config)
}
