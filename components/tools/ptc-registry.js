import { symbols } from '@deepseek-ai/cordis'
import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc'
import { JsonSchemaError, ToolArgsError, assertSupportedJsonSchema } from '@deepseek-ai/dsh-tools'
import { projectCommandBinding } from './command-bindings.js'
import { assertSafeCommand, assertSafePath } from './input-guards.js'
import { withGrepRegexRuntime } from './ptc-program.js'
import { normalizeJsonSchema } from './schema.js'
import { runCodeGuidance, withSessionPermissions } from './run-code.js'

export { Config, inject } from '@deepseek-ai/dsh-tool-registry-ptc'
export const name = 'meteo-ptc-registry'

const JSON_RULE = 'Tool arguments must be lossless JSON.'
const READ_EXAMPLE = "- Inspecting a tool result directly shows the text that tool call returns; for example, `inspect(await tools.read({ file_path: 'README.md' }))` prints its line-numbered content."
const SDK_DECLARATIONS = '\n\nProgram-only SDK bindings:\n\n```ts\n'
const BASH_CALL = /inspect\((await tools\.bash\(\{ (?:description: 'Show current directory', )?command: 'pwd' \}\))\)/
const GREP_SECTION_HEADING = 'Available `run_code` tool `grep`:'
const NEXT_TOOL_HEADING = '\n\nAvailable `run_code` tool `'
const SHELL_TOOLS = new Set(['bash', 'pwsh'])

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

  if (['package.json', 'README.md'].every(file_path => acceptsExample(read, { file_path }))) {
    examples.push([
      'const results = await Promise.all([',
      "  tools.read({ file_path: 'package.json' }),",
      "  tools.read({ file_path: 'README.md' }),",
      '])',
      'inspect(...results)',
    ].join('\n'))
  } else if (acceptsExample(read, { file_path: 'README.md' })) {
    examples.push("const file = await tools.read({ file_path: 'README.md' })\ninspect(file)")
  }

  const canScopedGrep = acceptsExample(grep, { literal: ['intro', 'missing'], include: '*.md' })
  const canMultiGrep = canScopedGrep || acceptsExample(grep, { literal: ['intro', 'missing'] })
  const canReadOffset = acceptsExample(read, { file_path: 'README.md', offset: 1 })
  if (canMultiGrep) {
    const grepCall = canScopedGrep
      ? "const found = await tools.grep({ literal: ['intro', 'missing'], include: '*.md' })"
      : "const found = await tools.grep({ literal: ['intro', 'missing'] })"
    if (canReadOffset) {
      examples.push([
        grepCall,
        'if (found.matches.length === 1) {',
        '  const hit = found.matches[0]',
        '  const excerpt = await tools.read({ file_path: hit.path, offset: Math.max(1, hit.lineNumber - 1) })',
        '  inspect(excerpt)',
        '} else if (found.matches.length <= 10) {',
        '  inspect(found)',
        '} else {',
        '  inspect({ count: found.matches.length, files: [...new Set(found.matches.map(m => m.path))].slice(0, 10) })',
        '}',
      ].join('\n'))
    } else {
      examples.push([
        grepCall,
        'if (found.matches.length <= 10) {',
        '  inspect(found)',
        '} else {',
        '  inspect({ count: found.matches.length, files: [...new Set(found.matches.map(m => m.path))].slice(0, 10) })',
        '}',
      ].join('\n'))
    }
  }

  const canScopedRegexGrep = acceptsExample(grep, { pattern: ['intro', 'missing'], include: '*.md' })
  const canRegexGrep = canScopedRegexGrep || acceptsExample(grep, { pattern: ['intro', 'missing'] })
  if (canRegexGrep) {
    const regexCall = canScopedRegexGrep
      ? "const regexHits = await tools.grep({ pattern: [/\\bintro\\b/i, /\\bmissing\\b/], include: '*.md' })"
      : 'const regexHits = await tools.grep({ pattern: [/\\bintro\\b/i, /\\bmissing\\b/] })'
    examples.push(`${regexCall}\ninspect(regexHits)`)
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

function projectGrepSdkDeclaration(declarations, tools) {
  if (!acceptsExample(tools.get('grep')?.parameters, { pattern: ['intro', 'missing'] })) {
    return declarations
  }
  const start = declarations.indexOf(GREP_SECTION_HEADING)
  if (start < 0) return declarations
  const next = declarations.indexOf(NEXT_TOOL_HEADING, start + GREP_SECTION_HEADING.length)
  const sectionEnd = next < 0 ? declarations.length : next
  const section = declarations.slice(start, sectionEnd)
  const updated = section.replace('pattern?: string | string[];', 'pattern?: RegExp | string | (RegExp | string)[];')
  if (updated === section) return declarations
  return declarations.slice(0, start) + updated + declarations.slice(sectionEnd)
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
    + ' Arguments are snapshotted before dispatch; pass only optional properties with concrete values and omit unset fields.')
  instructions += '- Pass focused results (such as a read window or small match set) directly to `inspect` to keep their full rendered text;'
    + ' filter or summarize in code when a search or listing returns many entries.'
    + ' Batch directly relevant independent reads with `Promise.all` (or `Promise.allSettled` when partial outcomes matter).'
  const preamble = [instructions, program].filter(Boolean).join('\n\n')
  return preamble + fileExamples(tools) + projectGrepSdkDeclaration(sdk.slice(end), tools)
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
    const runtime = ctx.get('ptcRuntime')
    super(scoped, {
      name: 'run_code', config, host: 'bound',
      ...(runtime ? { runtime: withGrepRegexRuntime(runtime, { originalSymbol: symbols.original }) } : {}),
      description: 'Run one focused TypeScript stage against the SDK bindings and inspect the results needed for the current goal. '
        + 'Reuse established context, issue the narrowest calls required, and proceed once you have sufficient evidence. '
        + 'When an error, partial outcome, or cancellation occurs, check the affected state and adjust only the failing step.',
    })
    this.#context = ctx
  }

  mountRoot() {
    const context = this.#context
    const registry = this
    return context.effect(function* () {
      yield PtcToolRegistry.prototype.mountRoot.call(registry)
      yield context.on('tools/pre-execute', (exec, next) => {
        if (SHELL_TOOLS.has(exec.name)) {
          assertSafeCommand(exec.arguments?.command, ToolArgsError)
          assertSafePath(exec.arguments?.workdir, 'workdir', ToolArgsError)
        }
        return next()
      })
    }, 'meteo-ptc-registry.root')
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
