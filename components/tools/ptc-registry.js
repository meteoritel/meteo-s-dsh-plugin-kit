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

function acceptsExample(schema, args) {
  if (schema?.type !== 'object' || schema.oneOf) return false
  if (schema.required?.some(key => !Object.hasOwn(args, key))) return false
  return Object.entries(args).every(([key, value]) => {
    const field = schema.properties?.[key]
    if (!field || field.oneOf) return false
    if (field.type !== typeof value && !(field.type === 'integer' && Number.isInteger(value))) return false
    return (field.const === undefined || field.const === value) && (!field.enum || field.enum.includes(value))
  })
}

function fileExamples(tools) {
  const examples = []
  const read = tools.get('read')?.parameters
  if (acceptsExample(read, { file_path: 'README.md' })) {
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
  instructions += '- Pass unmodified results individually to `inspect` to keep their rendered text.'
    + ' Use `Promise.allSettled` when every independent outcome matters, even on rejection.'
  const preamble = [instructions, program].filter(Boolean).join('\n\n')
  return preamble + fileExamples(tools) + sdk.slice(end)
}

function projectBinding(tool) {
  try {
    assertSupportedJsonSchema(tool.parameters)
  } catch (error) {
    if (!(error instanceof JsonSchemaError)) {
      throw error
    }
    return { ...tool, origin: tool, parameters: normalizeJsonSchema(tool.parameters) }
  }
  return projectCommandBinding(tool)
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
    return super.bindings(scope, toolStep).map(projectBinding)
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
