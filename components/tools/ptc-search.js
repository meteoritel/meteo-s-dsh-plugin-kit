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
        if (tool.name === 'grep') {
          return ctx.tools.register(withLiteralGrep(tool, { maxMatches: config.grepMaxMatches, ToolArgsError }))
        }
        if (tool.name === 'glob') {
          const preview = config.sampleOverCapGlobResults
            ? 'samples across top-level entries' : 'keeps the first paths'
          return ctx.tools.register({
            ...tool,
            origin: tool,
            description: 'Find files, not directories, including hidden and ignored files. paths contains all collected paths in modification-time order; incomplete flags gaps in search coverage.'
              + ` Direct inspection previews up to ${config.globMaxResults} paths; above that it ${preview}. Invalid globs reject; narrow the search on raw output overflow.`,
          })
        }
        return ctx.tools.register(tool)
      },
    },
  })
  return applySearch(searchContext, config)
}
