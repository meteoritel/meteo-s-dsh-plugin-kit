import z from '@deepseek-ai/schemastery'
import { LocalShellConfigFields } from '@deepseek-ai/dsh-shell-local'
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
  ...LocalShellConfigFields,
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
    return bashCommandArgv(this.runtime(), spec.command)
  }

  confine(command, policy, signal) {
    return this.ctx.sandbox.confine(bashCommandArgv(this.runtime(), command), policy, signal)
  }

  execute(spec) {
    return super.execute({ ...spec, env: runtimeEnvironment(this.runtime(), spec.env) })
  }
}

export default CoreutilsBashExecutor
