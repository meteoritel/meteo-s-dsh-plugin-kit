import { ESCALATION_SCHEMA_FIELDS } from '@deepseek-ai/dsh-sandbox'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { nativeDeclarations } from './permissions.js'

export const name = 'meteo-native-registry'
export const inject = ['tools']

export function apply(ctx) {
  ctx.tools.setRoot(nativeDeclarations(ctx, new NativeToolRegistry(), ESCALATION_SCHEMA_FIELDS))
}
