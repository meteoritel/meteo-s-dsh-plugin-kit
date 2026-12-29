import { stripTypeScriptTypes } from 'node:module'
import { isDeepStrictEqual } from 'node:util'

function programFailure(code, text) {
  const diagnostic = /^(?:Error: )?code run failed \(exception\): (.*)/.exec(text)?.[1]
  if (!diagnostic || typeof code !== 'string') return 'unattributed'
  // Only replay the type-erasure step. A runtime exception can follow completed side effects.
  try {
    stripTypeScriptTypes(code)
  } catch (error) {
    return error.code === 'ERR_INVALID_TYPESCRIPT_SYNTAX' ? 'program-syntax' : 'unattributed'
  }
  if (diagnostic === 'ToolCallError: binding arguments must be lossless JSON') return 'binding'
  if (diagnostic.startsWith('ToolCallError:')) return 'nested-error'
  const message = /^throw new Error\("([^"\\]*)"\);?$/.exec(code.trim())?.[1]
  if (message !== undefined && diagnostic === `Error: ${message}`) return 'script'
  return 'unattributed'
}

function classify(call, result, meta) {
  const { name, code, args } = call
  const text = result.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
  if (code === 'ABORTED_BEFORE_DISPATCH') return 'skipped'
  if (call.invalidJson) return 'outer-json'
  if (result.isError) {
    switch (code) {
      case 'UNKNOWN_TOOL':
      case 'TOOL_CONTEXT_UNAVAILABLE':
      case 'CODE_RUN_UNAVAILABLE': return 'unavailable'
      case 'PERMISSION_DENIED':
      case 'APPROVAL_REJECTED':
      case 'SANDBOX_ESCALATION_REJECTED': return 'denied'
      case 'FS_NOT_FOUND': return 'not-found'
      case 'ABORTED': return 'aborted'
      case 'INVALID_ARGS': return name === 'run_code' ? 'outer-arguments' : 'tool-arguments'
      case 'CODE_RUN_FAILED': return programFailure(args?.code, text)
      default: return 'unattributed'
    }
  }
  if (name === 'glob' || name === 'grep') {
    if (text.includes('(Incomplete result: ripgrep reported an error')) return 'partial'
    if (meta?.truncated) return 'truncated'
    if (meta?.total === undefined) return 'unobserved'
    if (meta?.total === 0) return 'empty'
  }
  if (name === 'read' && meta?.lines && meta.offset + meta.lines.length - 1 < meta.totalLines) return 'truncated'
  if (name === 'bash' || name === 'pwsh') {
    if (text.includes('[sandbox: file access denied under ')) return 'denied'
    const exit = /(?:^|\n)\[exit code: (-?\d+)\]$/.exec(text)
    if (exit && Number(exit[1]) !== 0) return 'command-exit'
    if (text.includes('[output truncated;')) return 'truncated'
  }
  return 'ok'
}

function rootCall(data, seq) {
  const call = { id: data.callId, name: data.name, seq, turn: data.turn, step: data.step }
  try {
    call.args = data.arguments ? JSON.parse(data.arguments) : {}
  } catch {
    call.invalidJson = true
  }
  return call
}

function sameDispatch(call, data) {
  return call.rootCallId === data.rootCallId && call.parentCallId === data.parentCallId
    && call.name === data.name && isDeepStrictEqual(call.args, data.arguments)
}

function countPrograms(roots, nested) {
  const withDispatch = new Set(nested.map(call => call.rootCallId))
  let count = 0
  for (const root of roots) {
    if (root.name !== 'run_code') continue
    if (withDispatch.has(root.id) || ['ok', 'program-syntax', 'binding', 'script', 'nested-error'].includes(root.outcome)) {
      count++
    } else if (!['outer-json', 'outer-arguments', 'denied', 'unavailable', 'skipped'].includes(root.outcome)) {
      return null
    }
  }
  return count
}

export function analyzeTrace(events) {
  const roots = new Map()
  const nested = new Map()
  const issues = []

  for (const { type, data, seq } of events.toSorted((a, b) => a.seq - b.seq)) {
    const sub = type === 'tool/ptc-dispatch-start' || type === 'tool/ptc-dispatch'
    if (!sub && type !== 'tool/call' && type !== 'tool/result') continue
    const entries = sub ? nested : roots
    const id = sub ? data.subCallId : data.callId ?? data.message.toolCallId
    const call = entries.get(id)
    if (type === 'tool/call' || type === 'tool/ptc-dispatch-start') {
      if (call) {
        issues.push({ id, seq, reason: 'duplicate-start' })
      } else if (sub) {
        const { rootCallId, parentCallId, name } = data
        const root = roots.get(rootCallId)
        const parent = parentCallId === rootCallId ? root : nested.get(parentCallId)
        if (!root || !parent || parent.endSeq !== undefined || (parent !== root && parent.rootCallId !== rootCallId)) {
          issues.push({ id, seq, reason: 'invalid-parent' })
        }
        entries.set(id, { id, seq, rootCallId, parentCallId, name, args: data.arguments })
      } else {
        entries.set(id, rootCall(data, seq))
      }
      continue
    }
    if (!call) {
      issues.push({ id, seq, reason: 'missing-start' })
    } else if (call.endSeq !== undefined) {
      issues.push({ id, seq, reason: 'duplicate-result' })
    } else if (sub ? !sameDispatch(call, data) : call.turn !== data.turn || call.step !== data.step) {
      issues.push({ id, seq, reason: 'conflicting-result' })
    } else {
      if (sub && (roots.get(call.rootCallId)?.endSeq !== undefined || nested.get(call.parentCallId)?.endSeq !== undefined)) {
        issues.push({ id, seq, reason: 'parent-already-settled' })
      }
      const result = sub ? data : data.message
      call.endSeq = seq
      call.code = data.error?.code
      call.isError = result.isError === true
      call.outcome = classify(call, result, data.meta)
    }
  }

  const direct = [...roots.values()]
  const dispatches = [...nested.values()]
  const calls = [...direct, ...dispatches].sort((a, b) => a.seq - b.seq)
  for (const call of calls) {
    if (call.endSeq === undefined) {
      call.outcome = 'incomplete'
      issues.push({ id: call.id, seq: call.seq, reason: 'missing-result' })
    }
  }
  return {
    roots: direct,
    operations: calls.filter(call => call.name !== 'run_code' && call.outcome !== 'skipped'),
    skipped: calls.filter(call => call.outcome === 'skipped'),
    issues,
    counts: issues.length ? null : {
      rootCalls: roots.size,
      programsAtParser: countPrograms(direct, dispatches),
      startedSubCalls: nested.size,
    },
  }
}
