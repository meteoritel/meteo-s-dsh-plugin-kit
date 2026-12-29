import { z } from 'zod'
import { createJsonPostHandler, HttpRequestError } from '../../shared/http.js'
import { PlanError } from './artifacts.js'
import { PLAN_BRIDGE_SERVICE, PlanActionBridge } from './bridge.js'
import { copyPlanFile } from './file-clipboard.js'
import { feedbackSchema, revisionSchema } from './comments.js'
import { PLAN_API, PLAN_LIMITS } from './protocol.js'

export const name = 'meteo-plan-api'
export const inject = ['webServer', 'sessionController', 'workspaceRegistry']

const identity = { sessionId: z.string().regex(/^[\w-]+$/), planId: z.uuidv4() }
const current = { ...identity, revision: revisionSchema, expectedVersion: z.int().nonnegative() }
const requestSchema = z.union([
  z.strictObject({ ...identity, action: z.enum(['fileInfo', 'copyFile']) }),
  z.strictObject({ ...identity, action: z.literal('retryExit') }),
  z.strictObject({
    ...identity,
    action: z.literal('snapshot'),
    known: z.strictObject({
      revision: revisionSchema,
      version: z.int().nonnegative(),
      phase: z.string(),
      queued: z.uuidv4().nullable(),
    }).optional(),
  }),
  z.strictObject({ ...current, action: z.literal('save'), feedback: feedbackSchema }),
  z.strictObject({ ...current, action: z.enum(['approve', 'revise']), requestId: z.uuidv4() }),
])

const CONFLICT_CODES = new Set(['conflict', 'stale', 'busy'])

export async function apply(ctx) {
  await ctx.plugin(PlanActionBridge)
  const handler = createJsonPostHandler({
    schema: requestSchema,
    maxBytes: PLAN_LIMITS.maxRequestBytes,
    requireOwner: true,
    invalidBodyCode: 'invalidFeedback',
    invalidBodyMessage: 'Invalid plan request',
    internalCode: 'unavailable',
    internalMessage: 'Plan operation failed',
    logContext: 'Plan file operation failed',
    logger: ctx.logger,
    async handle(request) {
      if (ctx.workspaceRegistry.archivedSessionIds.includes(request.sessionId)) {
        throw new HttpRequestError(403, 'denied', 'Archived session cannot be reviewed')
      }
      const { agent } = await ctx.sessionController.resolveAgent(request.sessionId)
      const bridge = ctx.get(PLAN_BRIDGE_SERVICE)
      const actions = bridge?.get(agent)
      if (!actions || agent.id !== request.sessionId) {
        throw new HttpRequestError(404, 'expired', 'Plan session is no longer active')
      }
      try {
        if (request.action === 'fileInfo' || request.action === 'copyFile') {
          const { path } = await actions.dispatch(agent, { action: 'fileInfo', planId: request.planId })
          const desktop = ctx.get('desktopFiles')?.canOpen() === true
          if (request.action === 'fileInfo') return { path, desktop }
          if (!desktop) throw new HttpRequestError(403, 'denied', 'Host desktop unavailable')
          await copyPlanFile(path)
          return { copied: true }
        }
        return await actions.dispatch(agent, request)
      } catch (error) {
        if (CONFLICT_CODES.has(error?.code)) {
          const latest = await actions.dispatch(agent, { action: 'snapshot', planId: request.planId })
          throw new HttpRequestError(409, error.code, error.message, { latest })
        }
        throw error
      }
    },
    mapError(error) {
      if (error instanceof PlanError) return { status: 400, code: error.code, message: error.message }
      if (error instanceof RangeError) return { status: 400, code: 'anchor', message: error.message }
      if (error?.code === 'ENOENT') return { status: 500, code: 'missing', message: 'Plan artifact missing' }
      return null
    },
  })

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PLAN_API,
    auth: 'required',
    handler,
  }))
}
