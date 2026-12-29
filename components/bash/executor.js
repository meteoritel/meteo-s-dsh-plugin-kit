import z from '@deepseek-ai/schemastery'
import { SandboxBashExecutor } from '@deepseek-ai/dsh-bash-sandbox'
import {
  bashCommandArgv,
  coreutilsPathSchema,
  environmentPath,
  readCoreutilsPathConfig,
  resolveCoreutilsRuntime,
  runtimeEnvironment,
} from './resolve.js'

export const name = 'meteo-bash'
export const inject = ['subprocess', 'sandbox', 'sandboxPolicy']

export const Config = z.object({
  cwd: z.string().volatile(),
  timeoutMs: z.number().default(120000).volatile(),
  maxTimeoutMs: z.number().default(600000).volatile(),
  maxOutputBytes: z.number().default(64000).volatile(),
  maxSpillBytes: z.number().default(64 * 1024 * 1024).volatile(),
  graceMs: z.number().default(3000).volatile(),
  ...coreutilsPathSchema(z),
})

export class CoreutilsBashExecutor extends SandboxBashExecutor {
  static inject = inject
  static Config = Config

  runtime() {
    const config = readCoreutilsPathConfig(this.config)
    const key = JSON.stringify({
      ...config,
      PATH: environmentPath(),
      ProgramFiles: process.env.ProgramFiles,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      USERPROFILE: process.env.USERPROFILE,
    })
    if (this.runtimeCache?.key !== key) {
      this.runtimeCache = { key, value: resolveCoreutilsRuntime(config) }
    }
    return this.runtimeCache.value
  }

  get program() {
    return { dialect: 'bash', executable: this.runtime().bashPath }
  }

  argv(spec) {
    const command = typeof spec === 'string' ? spec : spec.command
    return bashCommandArgv(this.runtime(), command)
  }

  spawnSpec(spec, argv, stdoutMaxBytes, signal) {
    const spawn = super.spawnSpec(spec, argv, stdoutMaxBytes, signal)
    return {
      ...spawn,
      env: runtimeEnvironment(this.runtime(), spawn.env),
    }
  }

  confine(command, policy, signal) {
    return this.ctx.sandbox.confine(this.argv(command), policy, signal)
  }

  async execute(spec) {
    const { mode } = spec.sandboxPolicy
    // Confined modes delegate polymorphically through SandboxBashExecutor -> this.confine().
    if (mode !== 'danger-full-access') return super.execute(spec)
    // LocalBashExecutor.execute hardcodes `[executable, '-c', command]` without --noprofile --norc.
    return CoreutilsBashExecutor.decorateResult(
      await this.executeArgv(spec, this.argv(spec)),
      result => ({ ...result, sandbox: { mode, denied: false } }),
    )
  }
}

export default CoreutilsBashExecutor
