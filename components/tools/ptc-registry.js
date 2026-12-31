import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc'
import { JsonSchemaError, assertSupportedJsonSchema } from '@deepseek-ai/dsh-tools'
import { projectCommandBinding } from './command-bindings.js'
import { normalizeJsonSchema } from './schema.js'
import { runCodeGuidance, withSessionPermissions } from './run-code.js'

export { Config, inject } from '@deepseek-ai/dsh-tool-registry-ptc'
export const name = 'meteo-ptc-registry'

const JSON_RULE = 'Tool arguments must be lossless JSON.'
const READ_EXAMPLE = "- Inspecting a tool result directly shows the text that tool call returns; for example, `inspect(await tools.read({ file_path: 'README.md' }))` prints its line-numbered content."
const SDK_DECLARATIONS = '\n\nProgram-only SDK bindings:\n\n```ts\n'
const BASH_CALL = /inspect\((await tools\.bash\(\{ (?:description: 'Show current directory', )?command: 'pwd' \}\))\)/

function acceptsValue(node, value) {
  if (!node) return false
  if (Array.isArray(node.oneOf)) {
    return node.oneOf.filter(branch => acceptsValue(branch, value)).length === 1
  }
  if (node.type === 'array') {
    return Array.isArray(value) && (!node.items || value.every(item => acceptsValue(node.items, item)))
  }
  if (node.type === 'integer') {
    if (!Number.isInteger(value)) return false
  } else if (node.type !== typeof value) {
    return false
  }
  return (node.const === undefined || node.const === value) && (!node.enum || node.enum.includes(value))
}

function acceptsExample(schema, args) {
  if (schema?.type !== 'object' || schema.oneOf) return false
  if (schema.required?.some(key => !Object.hasOwn(args, key))) return false
  return Object.entries(args).every(([key, value]) => acceptsValue(schema.properties?.[key], value))
}

function fileExamples(tools) {
  const examples = []
  const grep = tools.get('grep')?.parameters
  const read = tools.get('read')?.parameters
  const canMultiGrep = acceptsExample(grep, { literal: ['intro', 'missing'] })
  const canReadWindow = acceptsExample(read, { file_path: 'README.md', offset: 1, limit: 3 })

  if (canMultiGrep && canReadWindow) {
    examples.push([
      "const found = await tools.grep({ literal: ['intro', 'missing'] })",
      'if (found.matches.length === 1) {',
      '  const hit = found.matches[0]',
      '  const excerpt = await tools.read({ file_path: hit.path, offset: Math.max(1, hit.lineNumber - 1), limit: 3 })',
      '  inspect(excerpt)',
      '} else {',
      '  inspect({ count: found.matches.length, files: [...new Set(found.matches.map(m => m.path))].slice(0, 10) })',
      '}',
    ].join('\n'))
  } else if (canMultiGrep) {
    examples.push([
      "const found = await tools.grep({ literal: ['intro', 'missing'] })",
      'inspect({ count: found.matches.length, files: [...new Set(found.matches.map(m => m.path))].slice(0, 10) })',
    ].join('\n'))
  } else if (acceptsExample(read, { file_path: 'README.md' })) {
    examples.push("const file = await tools.read({ file_path: 'README.md' })\ninspect(file)")
  }

  if (['package.json', 'README.md'].every(file_path => acceptsExample(read, { file_path, limit: 1 }))) {
    examples.push([
      'const results = await Promise.all([',
      "  tools.read({ file_path: 'package.json', limit: 1 }),",
      "  tools.read({ file_path: 'README.md', limit: 1 }),",
      '])',
      'inspect(...results)',
    ].join('\n'))
  }
  const content = ['# Notes', '', 'Ready.', '']
  if (acceptsExample(tools.get('write')?.parameters, { file_path: 'notes.md', content: content.join('\n') })) {
    examples.push([
      `const content = ${JSON.stringify(content)}.join('\\n')`,
      "const saved = await tools.write({ file_path: 'notes.md', content })",
      'inspect(saved)',
    ].join('\n'))
  }
  const patch = ['*** Begin Patch', '*** Add File: note.txt', '+Ready.', '*** End Patch', '']
  if (acceptsExample(tools.get('apply_patch')?.parameters, { input: patch.join('\n') })) {
    examples.push([
      `const input = ${JSON.stringify(patch)}.join('\\n')`,
      'const applied = await tools.apply_patch({ input })',
      'inspect(applied)',
    ].join('\n'))
  }
  return examples.map(code => `\n\n\`\`\`js\n${code}\n\`\`\``).join('')
}

export function projectSdkInstructions(sdk, bindings, program) {
  const end = sdk.indexOf(SDK_DECLARATIONS)
  const header = sdk.slice(0, end)
  const tools = new Map(bindings.map(tool => [tool.name, tool]))
  const hasBashExample = header.includes('tools.bash(')
  const supported = end >= 0 && header.startsWith('## Writing code for run_code\n\n')
    && header.endsWith(READ_EXAMPLE) && header.includes(JSON_RULE)
    && (!hasBashExample || (tools.has('bash') && BASH_CALL.test(header)))
  if (!supported) {
    return [program, sdk].filter(Boolean).join('\n\n')
  }

  // Keep the host's Bash example selection after sandbox projection.
  let instructions = header.slice(0, -READ_EXAMPLE.length)
  if (hasBashExample) {
    instructions = instructions.replace(BASH_CALL, 'const shell = $1; inspect(shell)')
  }

  instructions = instructions.replace(JSON_RULE, JSON_RULE
    + ' Arguments are snapshotted before dispatch. Omit optional properties you do not set;'
    + ' explicit `undefined` rejects the call before the tool starts.')
  instructions += '- Pass small unmodified results (such as a read window) individually to `inspect` to keep their rendered text;'
    + ' for large search or listing results, filter, group, or summarize in code before calling `inspect`.'
    + ' Use `Promise.allSettled` when every independent outcome matters, even on rejection.'
  const preamble = [instructions, program].filter(Boolean).join('\n\n')
  return preamble + fileExamples(tools) + sdk.slice(end)
}

export function projectBinding(tool, options) {
  let binding = tool
  try {
    assertSupportedJsonSchema(tool.parameters)
  } catch (error) {
    if (!(error instanceof JsonSchemaError)) {
      throw error
    }
    binding = { ...tool, origin: tool, parameters: normalizeJsonSchema(tool.parameters) }
  }
  return projectCommandBinding(binding, options)
}

class PtcRegistry extends PtcToolRegistry {
  #context

  constructor(ctx, config) {
    const scoped = ctx.extend({ tools: withSessionPermissions(ctx) })
    super(scoped, {
      name: 'run_code', config, host: 'bound',
      description: 'Run one stage: validate input, parse, execute calls, collect results. Check each result against the goal. '
        + 'Program completion does not imply every call succeeded. A root error alone does not identify what ran. '
        + 'If the failure stage, tool start or effects are unclear, verify the affected state first. '
        + 'Stop denied or cancelled actions. Correct only the failing input or step; never blindly replay the program.',
    })
    this.#context = ctx
  }

  // Only project schemas for the SDK and program dispatch. The Host owns the shared definitions.
  bindings(scope, toolStep) {
    const resolved = super.bindings(scope, toolStep)
    const preferBashOverPwsh = resolved.some(tool => tool.name === 'pwsh')
    return resolved.map(tool => projectBinding(tool, { preferBashOverPwsh }))
  }

  renderSdk(toolStep) {
    const sdk = super.renderSdk(toolStep)
    const bindings = this.bindings(toolStep.agent, toolStep)
    if (!this.#context.get('sandboxPolicy')) {
      return projectSdkInstructions(sdk, bindings, '')
    }
    const program = runCodeGuidance(this.get('run_code').description, this.#context.get('ptcRuntime'))
    return projectSdkInstructions(sdk, bindings, program.sdk)
  }
}

export function apply(ctx, config) {
  new PtcRegistry(ctx, config).mountRoot()
}
