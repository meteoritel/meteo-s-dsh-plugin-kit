import { apply as applyFs } from '@deepseek-ai/dsh-tool-fs'

export { Config, inject } from '@deepseek-ai/dsh-tool-fs'
export const name = 'meteo-ptc-fs'

function fileBinding(tool, { readLimit, readMaxBytes, readMaxLineLength }) {
  const { parameters } = tool
  if (tool.name === 'apply_patch') {
    const { input } = parameters.properties
    const patch = {
      ...input,
      description: input.description + ' Match original lines in order. Merge overlapping hunks; do not reuse context consumed by a previous hunk.',
    }
    return {
      ...tool,
      origin: tool,
      parameters: { ...parameters, properties: { ...parameters.properties, input: patch } },
      description: 'Patch UTF-8 files. Preflight rejection changes nothing. A partial commit can return normally without rollback.'
        + ' Check cancelled and operations[].status, not just affectedPaths. Keep completed changes; skipped means not run.'
        + ' For failed or unknown operations, check changes and re-read affected paths, including both ends of a move.',
    }
  }
  if (tool.name !== 'read') {
    return tool
  }

  const { offset, limit } = parameters.properties
  return {
    ...tool,
    origin: tool,
    description: `Read a numbered UTF-8 line window. Lines longer than ${readMaxLineLength} characters are clipped.`
      + ' If lines is empty with totalLines > 0, the byte cap prevented progress. Do not repeat the same window.',
    parameters: {
      ...parameters,
      properties: {
        ...parameters.properties,
        offset: {
          ...offset,
          description: 'First line. Positive integer, default 1. Past EOF rejects except 1 on an empty file. If the last line number is below totalLines, continue at that number plus one.',
        },
        limit: {
          ...limit,
          description: `Maximum lines to return. Positive integer from 1 to ${readLimit}; defaults to ${readLimit}. The ${readMaxBytes}-byte cap can end the window earlier.`,
        },
      },
    },
  }
}

export function apply(ctx, config) {
  const fsContext = ctx.extend({
    tools: {
      register(tool) {
        return ctx.tools.register(fileBinding(tool, config))
      },
    },
  })
  return applyFs(fsContext, config)
}
