import { createRequire, registerHooks } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export function loadDshHost(installDir = process.env.DSH_INSTALL_DIR) {
  if (!installDir) throw new Error('Run this check from the DSH Desktop environment with DSH_INSTALL_DIR set')
  const anchor = pathToFileURL(path.join(installDir, 'package.json'))
  const host = createRequire(anchor)
  return { anchor, host }
}

export async function withHostPeerResolution(anchor, loader) {
  const peers = registerHooks({
    resolve(name, context, next) {
      const parent = context.parentURL ?? ''
      if (name.startsWith('@deepseek-ai/') && (parent.includes('/components/') || parent.includes('/shared/'))) {
        return next(name, { ...context, parentURL: anchor.href })
      }
      return next(name, context)
    },
  })
  try {
    return await loader()
  } finally {
    peers.deregister()
  }
}

export function createMemoryAgent(host, ctx, { id, parent, events = [] }) {
  const { ArraySessionData } = host('@deepseek-ai/dsh-session-data')
  const { buildSessionHeader } = host('@deepseek-ai/dsh-session')
  const { Session } = host('@deepseek-ai/dsh-session-store')
  const { createScope } = host('@deepseek-ai/dsh-scope')
  const header = buildSessionHeader(id, { cwd: process.cwd() })
  const data = new ArraySessionData({ header, events: [...events], inheritedEventCount: 0 }, ctx.get('sessionData'))
  const agent = { id, session: Session.fromData(data, { mode: events.length ? 'restore' : 'create' }) }
  agent.ctx = createScope(ctx, agent, parent !== undefined ? { parent } : undefined).ctx
  return agent
}
