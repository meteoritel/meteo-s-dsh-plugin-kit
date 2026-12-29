export const PLAN_API = '/meteo-plan/api/file'
export const DECISION_SOURCE = 'meteo-plan'
export const PLAN_PROJECTION_KEY = 'meteoPlanFile'

export const PLAN_TOOLS = Object.freeze({
  read: 'plan_file_read',
  write: 'plan_file_write',
  edit: 'plan_file_edit',
  submit: 'plan_file_submit',
})

export const PLAN_MUTATION_TOOLS = Object.freeze([
  PLAN_TOOLS.write,
  PLAN_TOOLS.edit,
  PLAN_TOOLS.submit,
])

export const PLAN_PHASES = Object.freeze({
  drafting: 'drafting',
  pendingApproval: 'pending_approval',
  revisionRequested: 'revision_requested',
  approvedExecuting: 'approved_executing',
  executionEnded: 'execution_ended',
  withdrawn: 'withdrawn',
})

export const PLAN_LIMITS = Object.freeze({
  maxPlanBytes: 256 * 1024,
  maxComments: 32,
  maxTextLength: 2000,
  maxFeedbackBytes: 48 * 1024,
  maxRequestBytes: 64 * 1024,
  maxMetaBytes: 4096,
  contextWindow: 32,
})

export function planById(current, planId) {
  if (current.planId === planId) return current
  return Object.values(current.previous).find(plan => plan.planId === planId)
}

export function normalizePlan(raw) {
  return raw.replace(/\r\n?/g, '\n')
}

function splitPair(source, offset) {
  return /[\uD800-\uDBFF]/.test(source.charAt(offset - 1)) && /[\uDC00-\uDFFF]/.test(source.charAt(offset))
}

export function anchorAt(source, start, end) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > source.length
      || start >= end || splitPair(source, start) || splitPair(source, end)) {
    throw new RangeError('Invalid selection')
  }
  const before = source.slice(0, start)
  const quote = source.slice(start, end)
  const startLine = before.split('\n').length
  const endLine = startLine + quote.split('\n').length - 1
  const left = Math.max(0, start - PLAN_LIMITS.contextWindow)
  const right = Math.min(source.length, end + PLAN_LIMITS.contextWindow)
  return {
    range: {
      start,
      end,
      startLine,
      startColumn: start - before.lastIndexOf('\n'),
      endLine,
      endColumn: end - source.lastIndexOf('\n', end - 1),
    },
    quote,
    prefix: source.slice(splitPair(source, left) ? left + 1 : left, start),
    suffix: source.slice(end, splitPair(source, right) ? right - 1 : right),
  }
}

export function reanchor({ quote, prefix, suffix }, source) {
  if (!quote) return null
  let unique = -1
  let contextual = -1
  let count = 0
  for (let pos = source.indexOf(quote); pos !== -1; pos = source.indexOf(quote, pos + 1)) {
    unique = pos
    count++
    if (!source.slice(0, pos).endsWith(prefix) || !source.startsWith(suffix, pos + quote.length)) continue
    if (contextual !== -1) return null
    contextual = pos
  }
  const start = count === 1 ? unique : contextual
  return start === -1 ? null : anchorAt(source, start, start + quote.length)
}

export function relocate(comment, content) {
  const anchor = reanchor(comment, content)
  if (!anchor) return { ...comment, status: 'orphan' }
  return { ...comment, ...anchor, status: 'open' }
}
