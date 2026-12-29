import { anchorAt } from '../../components/plan/protocol.js'

const now = '2026-12-29T00:00:00.000Z'

export function makeComment(source, quote, body) {
  const start = source.indexOf(quote)
  return {
    id: crypto.randomUUID(), ...anchorAt(source, start, start + quote.length),
    body, status: 'open', createdAt: now, updatedAt: now,
  }
}
