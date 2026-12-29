import { dshPath } from '@deepseek-ai/dsh-home-paths'

export const PACKAGE_ID = 'dsh-meteo-plugin-kit'

export function kitDataPath(...segments) {
  return dshPath('data', PACKAGE_ID, ...segments)
}
