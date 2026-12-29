import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc'
import { JsonSchemaError, assertSupportedJsonSchema } from '@deepseek-ai/dsh-tools'
import { normalizeJsonSchema } from './schema.js'
import { withSessionPermissions } from './run-code.js'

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

function bashGuidance(schema) {
  const variants = schema.oneOf?.map(branch => branch.properties)
  const foreground = variants?.find(fields => fields?.kind?.const === 'foreground')
  if (!foreground?.exitCode || !foreground.stdout || !foreground.stderr) return ''
  if (!['background', 'promoted'].every(kind => variants.some(fields => fields?.kind?.const === kind && fields.jobId))) return ''
  return ' For foreground results, check `exitCode`, `stdout` and `stderr`. For background or promoted results, use `jobId`.'
}

export function projectSdkInstructions(sdk, bindings) {
  const end = sdk.indexOf(SDK_DECLARATIONS)
  if (!sdk.startsWith('## Writing code for run_code\n\n') || end < 0) return sdk
  const header = sdk.slice(0, end)
  if (!header.endsWith(READ_EXAMPLE) || !header.includes(JSON_RULE)) return sdk

  // The host decides whether its Bash example is valid after sandbox projection.
  const tools = new Map(bindings.map(tool => [tool.name, tool]))
  const bash = tools.get('bash')
  let instructions = header.slice(0, -READ_EXAMPLE.length)
  if (instructions.includes('tools.bash(')) {
    if (!bash || !BASH_CALL.test(instructions)) return sdk
    instructions = instructions.replace(BASH_CALL, 'const shell = $1; inspect(shell)')
  }
  instructions = instructions.replace(JSON_RULE, `${JSON_RULE} Omit optional properties you do not set. Explicit \`undefined\` is not a JSON value.`)
  instructions += '- Inspect each unmodified tool result directly to keep its rendered text. Await dependent calls and mutations in order.'
  if (bash) instructions += bashGuidance(bash.output.schema)
  return instructions + fileExamples(tools) + sdk.slice(end)
}

function projectBinding(tool) {
  try {
    assertSupportedJsonSchema(tool.parameters)
    return tool
  } catch (error) {
    if (!(error instanceof JsonSchemaError)) throw error
    return { ...tool, parameters: normalizeJsonSchema(tool.parameters) }
  }
}

class PtcRegistry extends PtcToolRegistry {
  // Only project schemas for the SDK and program dispatch. The Host owns the shared definitions.
  bindings(scope, toolStep) {
    return super.bindings(scope, toolStep).map(projectBinding)
  }

  renderSdk(toolStep) {
    const sdk = super.renderSdk(toolStep)
    return projectSdkInstructions(sdk, this.bindings(toolStep.agent, toolStep))
  }
}

export function apply(ctx, config) {
  const scoped = ctx.extend({ tools: withSessionPermissions(ctx) })
  new PtcRegistry(scoped, { name: 'run_code', config, host: 'bound' }).mountRoot()
}
