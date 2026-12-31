import { HarnessError } from '@deepseek-ai/dsh-llm'
import { apply as applySearch } from '@deepseek-ai/dsh-tool-fs-search'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { withLiteralGrep } from './grep.js'
import { assertSafePath } from './input-guards.js'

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
          const adapted = withLiteralGrep(tool, { maxMatches: config.grepMaxMatches, ToolArgsError, HarnessError })
          return ctx.tools.register({
            ...adapted,
            guidance: withGuidance(
              tool,
              'Use grep to search file contents, symbols, or error text directly, scoping path and include whenever the target area is known.'
                + ' Follow a match with read when surrounding context is needed to answer or edit.',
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
              'Use glob to locate files by name or path pattern, scoped to path when the target directory is known.'
                + ' Use a read-only shell listing when the task explicitly calls for directory entries or file metadata.',
            ),
            description: 'Find matching file paths (including hidden and ignored files) in modification-time order in paths.'
              + ` Direct inspect previews up to ${config.globMaxResults} paths (${preview} above that); filter or summarize larger lists in code.`,
            execute(args, exec) {
              assertSafePath(args?.path, 'path', ToolArgsError)
              assertSafePath(args?.pattern, 'pattern', ToolArgsError)
              return tool.execute(args, exec)
            },
          })
        }
        return ctx.tools.register(tool)
      },
    },
  })
  return applySearch(searchContext, config)
}
