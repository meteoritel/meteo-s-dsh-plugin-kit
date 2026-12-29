import fs from 'node:fs'

export function jsExpr(code) {
  return Object.freeze({ __yamlKind: 'js', code })
}

export function blockText(text, chomp = 'clip') {
  return Object.freeze({ __yamlKind: 'block', text, chomp })
}

export function yamlAnchor(name, text) {
  return Object.freeze({ __yamlKind: 'anchor', name, text })
}

export function yamlAlias(name) {
  return Object.freeze({ __yamlKind: 'alias', name })
}

export const PLAN_MODE_ANCHOR = 'plan-mode-instructions'

export const PLAN_MODE_INSTRUCTIONS = fs.readFileSync(
  new URL('./plan-mode-instructions.md', import.meta.url),
  'utf8',
).replace(/\r\n?/g, '\n')

export const SHELL_LIMITS = Object.freeze({
  cwd: jsExpr('process.cwd()'),
  timeoutMs: 120000,
  maxTimeoutMs: 600000,
  maxOutputBytes: 64000,
  maxSpillBytes: 67108864,
  graceMs: 3000,
})

const SKILL_DIR_EXPR = jsExpr(
  "process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills')",
)

const PROFILE_CONTEXT_DISABLED = jsExpr("!ctx.get('profileContext')")

function skillFilesystemEntry() {
  return {
    id: 'skill-filesystem',
    name: '@deepseek-ai/dsh-skill-filesystem',
    config: { customSkillDirs: [SKILL_DIR_EXPR] },
  }
}

function planningGroup(section) {
  return {
    id: 'planning',
    name: 'cordis:group',
    group: true,
    isolate: { planMode: true },
    config: [
      {
        id: 'plan-mode',
        name: '@deepseek-ai/dsh-plan-mode',
        config: { section },
      },
    ],
  }
}

function fullCompactionGroup() {
  return {
    id: 'compaction',
    name: 'cordis:group',
    group: true,
    isolate: { compaction: true, toolResultPruner: true },
    config: [
      { id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' },
      { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' },
      {
        id: 'tool-result-pruner',
        name: '@deepseek-ai/dsh-compaction-tool-result-pruner',
        config: { thresholdChars: 8192, headChars: 4096, tailChars: 1024 },
      },
    ],
  }
}

function sharedTailEntries({ includeCordis = true } = {}) {
  const entries = [
    { id: 'tool-subagent-control', name: '@deepseek-ai/dsh-tool-subagent-control', config: { interrupt: false } },
    {
      id: 'tool-subagent',
      name: '@deepseek-ai/dsh-tool-subagent',
      config: { provider: 'spawn', toolName: 'subagent', modelSelection: true, modelDiscovery: true },
    },
    {
      id: 'tool-subagent-fork',
      name: '@deepseek-ai/dsh-tool-subagent',
      config: { provider: 'fork', toolName: 'subagent_fork' },
    },
    { id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' },
    { id: 'tool-todo', name: '@deepseek-ai/dsh-tool-todo', config: { allowParallelInProgress: true } },
    { id: 'tool-web', name: '@deepseek-ai/dsh-tool-web', config: { fetch: true, searchTimeoutMs: 60000 } },
  ]
  if (includeCordis) entries.push({ id: 'tool-cordis', name: '@deepseek-ai/dsh-tool-cordis' })
  return entries
}

function executablePreset({ id, order, personaPrefix, definePlanAnchor = false, skillPosition = 'early', excludedSkills, includeCordis = true, includePtcRegistry = false, includeDocument = true, pluginMarketProfileGated = false }) {
  const plugins = [
    { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: personaPrefix } },
    { id: 'progress-updates', name: '@deepseek-ai/dsh-progress-updates' },
    { id: 'agent-instructions', name: '@deepseek-ai/dsh-agent-instructions', config: { maxBytes: 65536 } },
    { id: 'time-context', name: '@deepseek-ai/dsh-time-context' },
    { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash', disabled: jsExpr("process.platform === 'win32'") },
    { id: 'tool-pwsh', name: '@deepseek-ai/dsh-tool-pwsh', disabled: jsExpr("process.platform !== 'win32'") },
    { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs' },
    { id: 'tool-fs-search', name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } },
    { id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs' },
    { id: 'tool-schedule', name: '@deepseek-ai/dsh-tool-schedule' },
  ]

  if (skillPosition === 'early') {
    plugins.push(skillFilesystemEntry(), { id: 'tool-skill', name: '@deepseek-ai/dsh-tool-skill' })
  }

  plugins.push(
    { id: 'command-goal', name: '@deepseek-ai/dsh-command-goal' },
    { id: 'tool-goal', name: '@deepseek-ai/dsh-tool-goal' },
    planningGroup(definePlanAnchor ? yamlAnchor(PLAN_MODE_ANCHOR, PLAN_MODE_INSTRUCTIONS) : yamlAlias(PLAN_MODE_ANCHOR)),
    fullCompactionGroup(),
    ...sharedTailEntries({ includeCordis }),
  )

  if (skillPosition === 'late') {
    plugins.push(
      skillFilesystemEntry(),
      { id: 'tool-skill', name: '@deepseek-ai/dsh-tool-skill', ...(excludedSkills ? { config: { excludedSkills } } : {}) },
    )
  }

  if (includePtcRegistry) {
    plugins.push({ id: 'tool-registry-ptc', name: '@deepseek-ai/dsh-tool-registry-ptc' })
  }

  plugins.push({ id: 'present', name: '@deepseek-ai/dsh-tool-present' })
  if (includeDocument) {
    plugins.push({ id: 'tool-document', name: '@deepseek-ai/dsh-tool-document' })
  }
  plugins.push(
    { id: 'tool-plugin-manager', name: '@deepseek-ai/dsh-plugin-manager/tools', disabled: PROFILE_CONTEXT_DISABLED },
    {
      id: 'tool-plugin-market',
      name: '@deepseek-ai/dsh-plugin-market/tools',
      disabled: pluginMarketProfileGated ? PROFILE_CONTEXT_DISABLED : true,
    },
  )

  return { id: `preset-${id}`, name: '@deepseek-ai/dsh-agent-preset', config: { id, order, plugins } }
}

export function createUpstreamPresets() {
  return [
    executablePreset({
      id: 'standard',
      order: 1,
      personaPrefix: 'You are a coding agent powered by the {{model}} model.',
      definePlanAnchor: true,
    }),
    executablePreset({
      id: 'ptc',
      order: 3,
      personaPrefix: 'You are a coding agent powered by the {{model}} model.',
      includeCordis: false,
      includePtcRegistry: true,
    }),
    {
      id: 'preset-minimal',
      name: '@deepseek-ai/dsh-agent-preset',
      config: {
        id: 'minimal',
        order: 4,
        plugins: [
          {
            id: 'persona',
            name: '@deepseek-ai/dsh-persona',
            config: {
              prefix: 'You are a helpful software engineer assistant.',
              complete: true,
              includeRuntimeContext: false,
            },
          },
          {
            id: 'tool-fs',
            name: '@deepseek-ai/dsh-tool-fs',
            config: { read: false, readImage: true, write: false, edit: false },
          },
          {
            id: 'compaction',
            name: 'cordis:group',
            group: true,
            isolate: { compaction: true },
            config: [
              { id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' },
              { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' },
            ],
          },
          {
            id: 'persistent-shell',
            name: 'cordis:group',
            group: true,
            isolate: { terminals: true },
            config: [{ id: 'pty', name: '@deepseek-ai/dsh-terminal' }],
          },
        ],
      },
    },
    executablePreset({
      id: 'cordis',
      order: 5,
      personaPrefix: 'You are a coding agent powered by the {{model}} model. You help the user customize DeepSeek Harness itself.',
      skillPosition: 'late',
      excludedSkills: ['official-plugins', 'personalized-pages'],
      includeDocument: false,
      pluginMarketProfileGated: true,
    }),
  ]
}

export const PERSISTENT_BASH_DESCRIPTION = blockText([
  'Run commands in a bash shell',
  '* When invoking this tool, the contents of the "command" parameter does NOT need to be XML-escaped.',
  '* Network access depends on the task environment. Prefer configured mirrors/proxies when they are available.',
  '* State is persistent across command calls and discussions with the user.',
  "* To inspect a particular line range of a file, e.g. lines 10-25, try 'sed -n 10,25p /path/to/the/file'.",
  '* Please avoid commands that may produce a very large amount of output.',
  "* Please run long lived commands in the background, e.g. 'sleep 10 &' or start a server in the background.",
].join('\n'), 'strip')

export const PERSISTENT_PWSH_DESCRIPTION = blockText([
  'Run commands in a PowerShell shell',
  '* When invoking this tool, the contents of the "command" parameter does NOT need to be XML-escaped.',
  "* You don't have access to the internet via this tool.",
  '* State is persistent across command calls and discussions with the user.',
  '* Use native Windows paths (C:\\...) and $env:NAME variables; this is PowerShell, not bash.',
  '* Please avoid commands that may produce a very large amount of output.',
  "* Please run long lived commands in the background, e.g. 'Start-Job' or start a server with Start-Process.",
].join('\n'), 'strip')
