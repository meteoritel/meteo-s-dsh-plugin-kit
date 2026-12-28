import assert from 'node:assert/strict'
import test from 'node:test'
import { parseMarkdown } from '../../components/plan/client/anchors.js'
import { anchorAt, reanchor } from '../../components/plan/protocol.js'

function runs(source) {
  const result = []
  function visit(node) {
    if (node.children) node.children.forEach(visit)
    else if (node.offsets !== undefined) result.push(node)
  }
  visit(parseMarkdown(source))
  return result
}

test('rebind only a unique quote or exact context; do not guess by fuzzy score', () => {
  const original = 'Alpha: keep this.\nBeta: keep this.\n'
  const first = anchorAt(original, 7, 17)
  assert.equal(reanchor(first, 'Intro\n' + original).range.startLine, 2)
  assert.equal(reanchor(first, 'Alpha: keep this.\nInserted.\nBeta: keep this.\n'), null)
  assert.equal(reanchor(first, 'removed'), null)
  assert.equal(reanchor(first, '# New\nkeep this.').range.startLine, 2)
  assert.equal(reanchor({ quote: 'aa', prefix: '', suffix: '' }, 'aaa'), null)
})

test('source context keeps complete UTF-16 pairs', () => {
  const source = `${'x'.repeat(40)}🐱selected${'y'.repeat(40)}`
  const start = source.indexOf('selected')
  const context = anchorAt(source, start, start + 8)
  assert.equal(context.prefix.length, 32)
  assert.equal(context.suffix.length, 32)
  assert.equal(context.prefix.endsWith('🐱'), true)
  const edge = '🌷' + 'a'.repeat(31) + 'b'
  assert.equal(anchorAt(edge, 33, 34).prefix.length, 31)
})

test('source mapping uses local AST offsets across markup, repeated text and blocks', () => {
  const source = '\uFEFF# Text\n\n**Text** &amp; [Text](https://example.org) \\* `x`\n\n| title |\n|---|\n| 🌷 |\n\n  ```js\n  hi\n   x\n  ```'
  const nodes = runs(source)
  const spans = nodes.map(node => source.slice(node.offsets[0], node.offsets.at(-1)))
  assert.deepEqual(spans, ['Text', 'Text', ' &amp; ', 'Text', ' \\* ', 'x', 'title', '🌷', 'hi\n   x'])
  assert.deepEqual(nodes[2].offsets.map(i => i - nodes[2].offsets[0]), [0, 1, 6, 7])
  assert.equal(new Set(nodes.filter(n => n.value === 'Text').map(n => n.offsets[0])).size, 3)
  assert.equal(source.slice(nodes[1].offsets[0], nodes[3].offsets.at(-1)), 'Text** &amp; [Text')
  assert.equal(runs('a\n  b')[0].offsets, null)
})
