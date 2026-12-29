import { apply as applyFs } from '@deepseek-ai/dsh-tool-fs'

export { Config, inject } from '@deepseek-ai/dsh-tool-fs'
export const name = 'meteo-ptc-fs'

export function apply(ctx, config) {
  const { readLimit } = config
  const fsContext = ctx.extend({
    tools: {
      register(tool) {
        if (tool.name !== 'read') return ctx.tools.register(tool)
        const { parameters } = tool
        const { offset, limit } = parameters.properties
        return ctx.tools.register({
          ...tool,
          origin: tool,
          parameters: {
            ...parameters,
            properties: {
              ...parameters.properties,
              offset: {
                ...offset,
                description: 'First line to read. Positive integer, default 1. To continue, use the suggested offset or the last line returned plus one.',
              },
              limit: {
                ...limit,
                description: `Maximum lines to return. Positive integer from 1 to ${readLimit}; defaults to ${readLimit}. The byte limit may stop a read earlier.`,
              },
            },
          },
        })
      },
    },
  })
  return applyFs(fsContext, config)
}
