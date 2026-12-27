import { apply as applySearch } from '@deepseek-ai/dsh-tool-fs-search'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { withLiteralGrep } from './grep.js'

export { Config, inject } from '@deepseek-ai/dsh-tool-fs-search'
export const name = 'meteo-ptc-search'

export function apply(ctx, config) {
  // The PTC root lists only run_code. Adapt its binding before registration, in this preset only.
  const searchContext = ctx.extend({
    tools: {
      register(tool) {
        if (tool.name !== 'grep') return ctx.tools.register(tool)
        const grep = withLiteralGrep(tool, { maxMatches: config.grepMaxMatches, ToolArgsError })
        return ctx.tools.register(grep)
      },
    },
  })
  return applySearch(searchContext, config)
}
