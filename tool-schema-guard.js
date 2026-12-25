/**
 * Keeps registered tool schemas inside the JSON Schema subset `@deepseek-ai/dsh-tools`
 * enforces. External tool sources such as MCP servers send Draft-07 schemas, and the
 * PTC SDK generator rejects the whole tool schema when any keyword falls outside that
 * subset. Every root, native or PTC, reads the registrations this component updates.
 */
import { JsonSchemaError, ToolRegistryUnavailableError, assertSupportedJsonSchema } from '@deepseek-ai/dsh-tools'
import { normalizeJsonSchema } from './schema.js'

export const name = 'coreutils-tool-schema-guard'
export const inject = ['tools']

function replaceParameters(definition) {
  const descriptor = Object.getOwnPropertyDescriptor(definition, 'parameters')
  if (descriptor === undefined) return
  if (descriptor.writable === false) return
  if (descriptor.set === undefined && descriptor.writable !== true) return
  definition.parameters = normalizeJsonSchema(definition.parameters)
}

function normalizeDefinition(definition) {
  const visited = new Set()
  for (let current = definition; current !== undefined && !visited.has(current); current = current.origin) {
    visited.add(current)
    try {
      assertSupportedJsonSchema(current.parameters)
    } catch (error) {
      if (!(error instanceof JsonSchemaError)) throw error
      replaceParameters(current)
    }
  }
}

export function apply(ctx) {
  const sweep = () => {
    let definitions
    try {
      definitions = ctx.tools.getAll()
    } catch (error) {
      if (error instanceof ToolRegistryUnavailableError) return
      throw error
    }
    for (const definition of definitions) normalizeDefinition(definition)
  }
  ctx.on('tools/change', sweep)
  sweep()
}
