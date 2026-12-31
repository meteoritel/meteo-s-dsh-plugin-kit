import { apply as applyFs } from '@deepseek-ai/dsh-tool-fs'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { assertSafePath } from './input-guards.js'

export { Config, inject } from '@deepseek-ai/dsh-tool-fs'
export const name = 'meteo-ptc-fs'

const FILE_PATH_TOOLS = new Set(['read', 'write', 'edit', 'read_image'])

function withGuidance(tool, text) {
  return tool.guidance ? { ...tool.guidance, text } : undefined
}

function guardedFileExecute(execute) {
  return function executeWithPathGuard(args, exec) {
    assertSafePath(args?.file_path, 'file_path', ToolArgsError)
    return execute(args, exec)
  }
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
  if (tool.name === 'read') {
    const { offset, limit } = parameters.properties
    return {
      ...tool,
      origin: tool,
      guidance: withGuidance(
        tool,
        'Use read to inspect known text files directly, passing offset and limit when focusing on a slice of a large file.'
          + ' Locate unknown paths with glob or grep before reading.',
      ),
      description: `Read a numbered UTF-8 line window (lines clip at ${readMaxLineLength} chars; output caps at ${readMaxBytes} bytes).`
        + ' For whole-document parsing such as JSON.parse, confirm the returned lines cover totalLines intact.',
      parameters: {
        ...parameters,
        properties: {
          ...parameters.properties,
          offset: {
            ...offset,
            description: '1-based starting line (positive integer, default 1). Continue from the last returned line number + 1 when additional lines are needed.',
          },
          limit: {
            ...limit,
            description: `Maximum lines to return (positive integer from 1 to ${readLimit}, default ${readLimit}); windows also end at the ${readMaxBytes}-byte cap.`,
          },
        },
      },
      execute: guardedFileExecute(tool.execute),
    }
  }
  if (FILE_PATH_TOOLS.has(tool.name)) {
    return {
      ...tool,
      origin: tool,
      execute: guardedFileExecute(tool.execute),
    }
  }
  return tool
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
