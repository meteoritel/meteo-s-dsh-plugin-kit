import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfm } from 'micromark-extension-gfm'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { decodeNamedCharacterReference } from 'decode-named-character-reference'
import { anchorAt } from '../protocol.js'

export function reanchor(comment, source) {
  const { quote, prefix, suffix } = comment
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

function entityValue(name) {
  if (!name.startsWith('#')) return decodeNamedCharacterReference(name)
  const hex = name[1].toLowerCase() === 'x'
  const number = parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10)
  if (number > 0x10ffff) return null
  return String.fromCodePoint(number)
}

// A rendered character can span several source units. Null boundaries cannot be selected independently.
function textOffsets(raw, value, start) {
  const offsets = [start]
  let cursor = 0
  for (let i = 0; i < value.length;) {
    let token = raw[cursor]
    let shown = token
    if (token === '&') {
      const entity = /^&(#(?:[xX][\da-fA-F]+|\d+)|[A-Za-z][A-Za-z0-9]+);/.exec(raw.slice(cursor))
      const decoded = entity && entityValue(entity[1])
      if (decoded && value.startsWith(decoded, i)) {
        token = entity[0]
        shown = decoded
      }
    } else if (token === '\\' && /[!-/:-@[-`{-~]/.test(raw.charAt(cursor + 1))) {
      token = raw.slice(cursor, cursor + 2)
      shown = token[1]
    }
    if (!token || !value.startsWith(shown, i)) return null
    for (let j = 1; j < shown.length; j++) offsets.push(null)
    cursor += token.length
    i += shown.length
    offsets.push(start + cursor)
  }
  return cursor === raw.length ? offsets : null
}

function codeOffsets(raw, node, start) {
  const value = node.value
  if (node.type === 'inlineCode') {
    const ticks = /^`+/.exec(raw)[0].length
    const inner = raw.slice(ticks, -ticks).replaceAll('\n', ' ')
    const pad = inner === value ? 0 : 1
    if (inner.slice(pad, inner.length - pad) !== value) return null
    return Array.from({ length: value.length + 1 }, (_, i) => start + ticks + pad + i)
  }
  const lines = raw.split('\n')
  let cursor = start
  if (/^(`{3,}|~{3,})/.test(lines[0])) cursor += lines.shift().length + 1
  const offsets = []
  for (const [i, line] of value.split('\n').entries()) {
    const physical = lines[i]
    if (physical === undefined || !physical.endsWith(line)) return null
    const indent = physical.length - line.length
    if (!/^[\s>]*$/.test(physical.slice(0, indent))) return null
    for (let j = indent; j <= physical.length; j++) offsets.push(cursor + j)
    cursor += physical.length + 1
  }
  return offsets
}

export function parseMarkdown(source) {
  // Micromark consumes a leading BOM without counting it in its offsets.
  const bom = source.startsWith('\uFEFF') ? 1 : 0
  const tree = fromMarkdown(source, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] })
  function visit(node) {
    if (node.children) {
      node.children.forEach(visit)
      return
    }
    const start = node.position.start.offset + bom
    const raw = source.slice(start, node.position.end.offset + bom)
    if (node.type === 'text') node.offsets = textOffsets(raw, node.value, start)
    if (node.type === 'code' || node.type === 'inlineCode') node.offsets = codeOffsets(raw, node, start)
  }
  visit(tree)
  return tree
}

export function locate(root, selection, source, runs) {
  if (selection?.rangeCount !== 1 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null
  function boundary(node, offset) {
    if (node.nodeType !== 3) return null
    const run = runs.get(node.parentElement)
    return run?.offsets[run.from + offset]
  }
  const start = boundary(range.startContainer, range.startOffset)
  const end = boundary(range.endContainer, range.endOffset)
  if (!Number.isInteger(start) || !Number.isInteger(end) || start >= end) return null
  try { return anchorAt(source, start, end) } catch { return null }
}
