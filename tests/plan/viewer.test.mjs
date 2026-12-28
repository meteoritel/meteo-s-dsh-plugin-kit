import assert from 'node:assert/strict'
import test from 'node:test'
import { createViewer } from '../../components/plan/client/viewer.js'
import { anchorAt } from '../../components/plan/protocol.js'

const React = {
  Fragment: Symbol('Fragment'),
  createElement(type, props, ...children) {
    return { type, props: { ...(props ?? {}), children: children.length === 1 ? children[0] : children } }
  },
  useMemo: fn => fn(),
  useRef: value => ({ current: value }),
  useState: value => [typeof value === 'function' ? value() : value, () => {}],
  useEffect() {},
}

const reactNames = { className: 'class', htmlFor: 'for', tabIndex: 'tabindex', referrerPolicy: 'referrerpolicy', readOnly: 'readonly' }
const voidTags = new Set(['input', 'img', 'hr', 'br'])

function attribute(key, value) {
  if (key === 'children' || key === 'key' || key === 'ref' || key.startsWith('on') || value === undefined || typeof value === 'function') return ''
  key = reactNames[key] ?? key
  if (key === 'style') return ' style="' + Object.entries(value).map(([name, v]) => name.replace(/[A-Z]/g, c => '-' + c.toLowerCase()) + ':' + v).join(';') + '"'
  if (value === true) return ' ' + key
  if (value === false || value === null) return ''
  return ' ' + key + '="' + String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;') + '"'
}

function html(element) {
  if (element === null || element === undefined || typeof element === 'boolean') return ''
  if (Array.isArray(element)) return element.map(html).join('')
  if (typeof element !== 'object') return String(element).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const { type, props } = element
  const rest = { ...props }
  const children = rest.children
  delete rest.children
  const attrs = Object.entries(rest).map(([key, value]) => attribute(key, value)).join('')
  if (voidTags.has(type)) return '<' + type + attrs + '>'
  if (typeof type === 'string') return '<' + type + attrs + '>' + html(children) + '</' + type + '>'
  if (typeof type === 'function') return html(type({ ...rest, children }))
  return html(children)
}

const Viewer = createViewer(React)
const render = (source, comments = []) => html(Viewer({
  source, comments, onChange() {}, onQuote: () => true, t: key => key, readOnly: false,
}))

function find(element, predicate) {
  if (element === null || element === undefined || typeof element !== 'object') return null
  if (Array.isArray(element)) {
    for (const item of element) {
      const found = find(item, predicate)
      if (found) return found
    }
    return null
  }
  if (predicate(element)) return element
  return find(element.props?.children, predicate)
}

function mountViewer(props) {
  const states = []
  let cursor = 0
  const instance = {
    ...React,
    useState(initial) {
      const index = cursor++
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
      return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
    },
  }
  const Component = createViewer(instance)
  const draw = () => { cursor = 0; return Component(props) }
  let tree = draw()
  return {
    tree: () => tree,
    html: () => html(tree),
    click(predicate) {
      const node = find(tree, predicate)
      assert.ok(node, 'clickable element not found')
      node.props.onClick({ stopPropagation() {}, currentTarget: { closest: () => null } })
      tree = draw()
    },
    change(predicate, value) {
      const node = find(tree, predicate)
      assert.ok(node, 'editable element not found')
      node.props.onChange({ target: { value } })
      tree = draw()
    },
  }
}

test('preview renders GitHub-flavored Markdown with semantic blocks and no source line styling', () => {
  const source = [
    '# Plan', '', '## Steps', '', '1. First', '', '   Paragraph with **bold**, ~~old~~, `code` and [link](https://example.org).', '',
    '- Item', '- [x] Done', '', '> Quote', '', '| Name | Value |', '| --- | ---: |', '| A | B |', '',
    '```js', 'const x = 1', '```', '', '---', '',
    '![Logo](https://example.org/logo.png)', '', '[bad](javascript:alert(1))', '',
  ].join('\n')
  const output = render(source)
  assert.match(output, /class="mp-paper mp-markdown"/)
  assert.doesNotMatch(output, /mp-source-line|data-line=/)
  assert.match(output, /<h1><span>Plan<\/span><\/h1>/)
  assert.match(output, /<h2><span>Steps<\/span><\/h2>/)
  assert.match(output, /<ol><li><div class="mp-block" data-source-line="5"><p><span>First<\/span><\/p>/)
  assert.match(output, /<ul><li>/)
  assert.match(output, /<li class="mp-task-item"><input type="checkbox" checked disabled readonly>/)
  assert.match(output, /<blockquote><div class="mp-block" data-source-line="12"><p><span>Quote<\/span><\/p>/)
  assert.match(output, /<thead><tr><th><span>Name<\/span><\/th><th style="text-align:right"><span>Value<\/span><\/th><\/tr><\/thead>/)
  assert.match(output, /<tbody><tr><td><span>A<\/span><\/td><td style="text-align:right"><span>B<\/span><\/td><\/tr><\/tbody>/)
  assert.match(output, /<pre><code class="language-js"><span>const x = 1<\/span><\/code><\/pre>/)
  assert.match(output, /<a href="https:\/\/example.org" target="_blank" rel="noopener noreferrer"><span>link<\/span><\/a>/)
  assert.match(output, /<img class="mp-image" src="https:\/\/example.org\/logo.png" alt="Logo"/)
  assert.doesNotMatch(output, /href="javascript:/)
  assert.match(output, /<strong><span>bold<\/span><\/strong>/)
  assert.match(output, /<del><span>old<\/span><\/del>/)
  assert.match(output, /<hr>/)
})

test('commented ranges stay marked inside rendered inline text', () => {
  const source = '# Title\n\nHello world\n'
  const start = source.indexOf('world')
  const anchor = anchorAt(source, start, start + 5)
  const output = render(source, [{ id: 'c1', status: 'open', ...anchor, body: 'Keep this word' }])
  assert.match(output, /<mark title="Keep this word" class="mp-comment-mark">world<\/mark>/)
  assert.doesNotMatch(output, /mp-comment-float|mp-inline-comments/)
})

test('clicking a highlight opens one floating comment bubble that closes without leaving boxes', () => {
  const source = '# Title\n\nHello world\n'
  const start = source.indexOf('world')
  const anchor = anchorAt(source, start, start + 5)
  const view = mountViewer({
    source, comments: [{ id: 'c1', status: 'open', ...anchor, body: 'Keep this word' }],
    onChange() {}, onQuote: () => true, t: key => key, readOnly: false,
  })
  assert.doesNotMatch(view.html(), /mp-comment-float|mp-comment-bubble|mp-inline-comments/)
  const mark = find(view.tree(), element => element.type === 'mark')
  assert.equal(mark.props.className, 'mp-comment-mark')
  view.click(element => element.type === 'mark')
  const opened = view.html()
  assert.match(opened, /class="mp-comment-float"/)
  assert.match(opened, /class="mp-comment mp-comment-bubble"/)
  assert.match(opened, /<textarea[^>]*value="Keep this word"/)
  assert.doesNotMatch(opened, /mp-inline-comments/)
  view.click(element => element.type === 'button' && element.props['aria-label'] === 'closeBubble')
  assert.doesNotMatch(view.html(), /mp-comment-float|mp-comment-bubble/)
})

test('the comments panel opens and closes from its toggle', () => {
  const source = 'Hello world\n'
  const start = source.indexOf('world')
  const anchor = anchorAt(source, start, start + 5)
  const view = mountViewer({
    source, comments: [{ id: 'c1', status: 'open', ...anchor, body: 'Keep this word' }],
    onChange() {}, onQuote: () => true, t: key => key, readOnly: false,
  })
  assert.doesNotMatch(view.html(), /mp-comments-list/)
  const toggle = element => element.type === 'button' && element.props.className === 'mp-comments-toggle'
  view.click(toggle)
  assert.match(view.html(), /class="mp-comments-list"/)
  assert.match(view.html(), /<article class="mp-comment">/)
  view.click(toggle)
  assert.doesNotMatch(view.html(), /mp-comments-list/)
})

test('GitHub alerts render as labeled callouts without leaking the marker', () => {
  const output = render('# Title\n\n> [!NOTE]\n> Keep **this**\n')
  assert.match(output, /class="mp-alert mp-alert-note"/)
  assert.match(output, /class="mp-alert-label">NOTE<\/div>/)
  assert.match(output, /<strong><span>this<\/span><\/strong>/)
  assert.doesNotMatch(output, /\[!NOTE\]/)
})

test('the block comment button opens a composer and submits the trimmed body as a new comment', () => {
  let saved = []
  const view = mountViewer({
    source: 'Hello world\n', comments: [],
    onChange: comments => { saved = comments }, onQuote: () => true, t: key => key, readOnly: false,
  })
  view.click(element => element.props?.className === 'mp-block-comment')
  assert.match(view.html(), /class="mp-comment-composer"/)
  view.change(element => element.type === 'textarea' && element.props['aria-label'] === 'comment', '  Looks good  ')
  view.click(element => element.type === 'button' && String(element.props.className).includes('mp-composer-submit'))
  assert.equal(saved.length, 1)
  assert.equal(saved[0].body, 'Looks good')
  assert.equal(saved[0].quote, 'Hello world')
  assert.doesNotMatch(view.html(), /mp-comment-composer/)
})
