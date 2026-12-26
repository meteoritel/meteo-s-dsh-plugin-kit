import z from '@deepseek-ai/schemastery'
export { apply, inject, name } from './persona-plugin.js'

export const Config = z.object({
  personaDir: z.string().required(false),
})
