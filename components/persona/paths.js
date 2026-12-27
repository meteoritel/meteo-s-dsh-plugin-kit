import { dshPath } from '@deepseek-ai/dsh-home-paths'

export function resolveUserPersonaDir() {
  return dshPath('data', 'dsh-meteo-plugin-kit', 'personas')
}
