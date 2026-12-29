import fs from 'node:fs'

function jsExpr(code) {
  return Object.freeze({ __yamlKind: 'js', code })
}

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

function planningGroup() {
  return {
    id: 'planning',
    name: 'cordis:group',
    group: true,
    isolate: { planMode: true },
    config: [
      {
        id: 'plan-mode',
        name: '@deepseek-ai/dsh-plan-mode',
        config: { section: { __yamlKind: 'block', text: PLAN_MODE_INSTRUCTIONS } },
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

export function createAgentPreset() {
  const plugins = [
    { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: 'You are a coding agent powered by the {{model}} model.' } },
    { id: 'progress-updates', name: '@deepseek-ai/dsh-progress-updates' },
    { id: 'agent-instructions', name: '@deepseek-ai/dsh-agent-instructions', config: { maxBytes: 65536 } },
    { id: 'time-context', name: '@deepseek-ai/dsh-time-context' },
    { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash', disabled: jsExpr("process.platform === 'win32'") },
    { id: 'tool-pwsh', name: '@deepseek-ai/dsh-tool-pwsh', disabled: jsExpr("process.platform !== 'win32'") },
    { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs' },
    { id: 'tool-fs-search', name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } },
    { id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs' },
    { id: 'tool-cua', name: '@deepseek-ai/dsh-tool-cua', config: { exposedTool: 'cua' } },
    { id: 'tool-schedule', name: '@deepseek-ai/dsh-tool-schedule' },
    skillFilesystemEntry(),
    { id: 'tool-skill', name: '@deepseek-ai/dsh-tool-skill' },
    { id: 'command-goal', name: '@deepseek-ai/dsh-command-goal' },
    { id: 'tool-goal', name: '@deepseek-ai/dsh-tool-goal' },
    planningGroup(),
    fullCompactionGroup(),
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
    { id: 'tool-registry-ptc', name: '@deepseek-ai/dsh-tool-registry-ptc' },
    { id: 'tool-cordis', name: '@deepseek-ai/dsh-tool-cordis' },
    { id: 'present', name: '@deepseek-ai/dsh-tool-present' },
    { id: 'tool-document', name: '@deepseek-ai/dsh-tool-document' },
    { id: 'tool-plugin-manager', name: '@deepseek-ai/dsh-plugin-manager/tools', disabled: PROFILE_CONTEXT_DISABLED },
    { id: 'tool-plugin-market', name: '@deepseek-ai/dsh-plugin-market/tools', disabled: PROFILE_CONTEXT_DISABLED },
  ]

  return { id: 'preset-ptc', name: '@deepseek-ai/dsh-agent-preset', config: { id: 'ptc', order: 1, plugins } }
}
