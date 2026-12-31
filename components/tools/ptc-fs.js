import { apply as applyFs } from '@deepseek-ai/dsh-tool-fs'

export { Config, inject } from '@deepseek-ai/dsh-tool-fs'
export const name = 'meteo-ptc-fs'

function withGuidance(tool, text) {
  return tool.guidance ? { ...tool.guidance, text } : undefined
}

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
      guidance: withGuidance(
        tool,
        'Prefer apply_patch over separate edit calls for changes across files or separated regions.'
          + ' Give each hunk enough contiguous surrounding context from the current file to match one place.',
      ),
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
    guidance: withGuidance(
      tool,
      'Use read — not shell cat, sed, head, or tail — for text files.'
        + ' Read known paths directly with offset and limit; after a missing-path error, locate the real path before reading again.',
    ),
    description: `Read a numbered UTF-8 line window. Lines longer than ${readMaxLineLength} characters are clipped.`
      + ' If lines is empty with totalLines > 0, the byte cap prevented progress. Do not repeat the same window.'
      + ' Verify full coverage and no line clipping before passing text to a whole-document parser (e.g. JSON.parse).',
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
