import { apply as applySearch } from '@deepseek-ai/dsh-tool-fs-search'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { withLiteralGrep } from './grep.js'

export { Config, inject } from '@deepseek-ai/dsh-tool-fs-search'
export const name = 'meteo-ptc-search'

function withGuidance(tool, text) {
  return tool.guidance ? { ...tool.guidance, text } : undefined
}

export function apply(ctx, config) {
  // The PTC root lists only run_code. Adapt its binding before registration, in this preset only.
  const searchContext = ctx.extend({
    tools: {
      register(tool) {
        if (tool.name === 'grep') {
          const adapted = withLiteralGrep(tool, { maxMatches: config.grepMaxMatches, ToolArgsError })
          return ctx.tools.register({
            ...adapted,
            guidance: withGuidance(
              tool,
              'Use grep — not shell grep or rg — to search file contents; it can be the first call for symbols or error text, scoped with path and include when known.'
                + ' Read a local line window for context; no match or a text mention proves nothing about file existence.',
            ),
          })
        }
        if (tool.name === 'glob') {
          const preview = config.sampleOverCapGlobResults
            ? 'samples across top-level entries' : 'keeps the first paths'
          return ctx.tools.register({
            ...tool,
            origin: tool,
            guidance: withGuidance(
              tool,
              'Use glob — not shell find — to locate files by name or path pattern (files only, not directories).'
                + ' Use a permitted read-only shell only when directory layout or file metadata affects your next choice.',
            ),
            description: 'Find files, not directories, including hidden and ignored files. paths contains all collected paths in modification-time order; incomplete flags gaps in search coverage.'
              + ` Direct inspection previews up to ${config.globMaxResults} paths (above that it ${preview}, with no spill file in run_code); filter or summarize paths in code when larger.`
              + ' Invalid globs reject; narrow the search on raw output overflow.',
          })
        }
        return ctx.tools.register(tool)
      },
    },
  })
  return applySearch(searchContext, config)
}
