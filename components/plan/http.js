import { z } from 'zod'
import { actionsByAgent } from './actions.js'
import { PlanError } from './artifacts.js'
import { feedbackSchema, revisionSchema } from './comments.js'
import { PLAN_API } from './protocol.js'

export const name = 'meteo-plan-api'
export const inject = ['webServer', 'sessionController', 'workspaceRegistry']

const identity = { sessionId: z.string().regex(/^[\w-]+$/), planId: z.uuidv4() }
const current = { ...identity, revision: revisionSchema, expectedVersion: z.int().nonnegative() }
const requestSchema = z.union([
  z.strictObject({ ...identity, action: z.literal('retryExit') }),
  z.strictObject({ ...identity, action: z.literal('snapshot'), known: z.strictObject({
    revision: revisionSchema, version: z.int().nonnegative(), phase: z.string(), queued: z.uuidv4().nullable(),
  }).optional() }),
  z.strictObject({ ...current, action: z.literal('save'), feedback: feedbackSchema }),
  z.strictObject({ ...current, action: z.enum(['approve', 'revise']), requestId: z.uuidv4() }),
])

async function parseRequest(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 64 * 1024) throw new PlanError('invalidFeedback', 'Request too large')
    chunks.push(chunk)
  }
  try {
    return requestSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  } catch {
    throw new PlanError('invalidFeedback', 'Invalid plan request')
  }
}

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: PLAN_API, auth: 'required',
    async handler(req, res, peer) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      function send(status, payload) {
        res.statusCode = status
        res.end(JSON.stringify(payload))
      }
      if (peer?.principal.kind !== 'owner') return send(403, { error: 'denied' })
      if (req.method !== 'POST') return send(405, { error: 'method' })
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'])) return send(415, { error: 'type' })
      try {
        const request = await parseRequest(req)
        if (ctx.workspaceRegistry.archivedSessionIds.includes(request.sessionId)) return send(403, { error: 'denied' })
        const { agent } = await ctx.sessionController.resolveAgent(request.sessionId)
        const actions = actionsByAgent.get(agent)
        if (!actions || agent.id !== request.sessionId) return send(404, { error: 'expired' })
        try {
          send(200, { result: await actions.dispatch(agent, request) })
        } catch (error) {
          if (['conflict', 'stale', 'busy'].includes(error.code)) {
            const latest = await actions.dispatch(agent, { action: 'snapshot', planId: request.planId })
            return send(409, { error: error.code, latest })
          }
          throw error
        }
      } catch (error) {
        if (error instanceof PlanError) return send(400, { error: error.code })
        if (error instanceof RangeError) return send(400, { error: 'anchor' })
        ctx.logger.warn('Plan file operation failed: %s', error.message)
        send(500, { error: error.code === 'ENOENT' ? 'missing' : 'unavailable' })
      }
    },
  }))
}
