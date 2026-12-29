import assert from 'node:assert/strict'
import test from 'node:test'
import { createViewer } from '../../components/plan/client/viewer.js'
import { makeComment } from './comment.mjs'
import { createElement, textOf } from './elements.mjs'

function* elements(node) {
  if (!node?.props) return
  yield node
  for (const child of node.props.children) yield* elements(child)
}

function mount(source, options = {}) {
  const states = []
  let cursor = 0
  const Viewer = createViewer({
    createElement,
    useMemo: fn => fn(),
    useRef: value => ({ current: value }),
    useEffect() {},
    useState(initial) {
      const index = cursor++
      if (!(index in states)) states[index] = initial
      return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
    },
  })
  const props = { source, comments: [], t: key => key, ...options }
  function draw() {
    cursor = 0
    return [...elements(Viewer(props))]
  }
  let nodes = draw()
  const all = type => nodes.filter(node => node.type === type)
  const button = name => all('button').find(node => (node.props['aria-label'] ?? textOf(node)) === name)
  return {
    all, button,
    text: () => textOf(nodes[0]),
    click(node) {
      assert.notEqual(node.props.disabled, true)
      node.props.onClick({ stopPropagation() {}, currentTarget: { closest: () => null } })
      nodes = draw()
    },
    enter(value) {
      const [input] = all('textarea')
      input.props.onChange({ target: { value } })
      nodes = draw()
    },
  }
}

test('preview preserves GFM content and source mode shows the original markup', () => {
  const source = [
    '# Plan', '', '## Steps', '', '1. First', '', '   Paragraph with **bold**, ~~old~~ and `code`.', '',
    '- Item', '- [x] Done', '', '> Quote', '', '| Name | Value |', '| --- | ---: |', '| A | B |', '',
    '```js', 'const x = 1', '```', '', '---', '',
  ].join('\n')
  const { all, click, button } = mount(source, { readOnly: true })
  assert.deepEqual(all('h1').map(textOf), ['Plan'])
  assert.deepEqual(all('h2').map(textOf), ['Steps'])
  assert.match(textOf(all('ol')[0]), /First/)
  assert.equal(textOf(all('ul')[0]), 'ItemDone')
  assert.deepEqual(all('input').map(({ props }) => [props.type, props.checked, props.disabled]), [['checkbox', true, true]])
  assert.deepEqual(all('blockquote').map(textOf), ['Quote'])
  assert.deepEqual(all('th').map(textOf), ['Name', 'Value'])
  assert.deepEqual(all('td').map(textOf), ['A', 'B'])
  assert.deepEqual(all('code').map(textOf), ['code', 'const x = 1'])
  assert.deepEqual(all('strong').map(textOf), ['bold'])
  assert.deepEqual(all('del').map(textOf), ['old'])
  assert.equal(all('hr').length, 1)

  click(button('source'))
  assert.equal(button('source').props['aria-pressed'], true)
  assert.match(textOf(all('article')[0]), /\*\*bold\*\*, ~~old~~ and `code`/)
  assert.equal(all('h1').length, 0)
})

test('only safe links and remote images are actionable; blocked targets retain their labels', () => {
  const { all } = mount([
    '[link](https://example.org) ![Logo](https://example.org/logo.png)',
    '[bad](javascript:alert(1)) ![local](file:///secret.png)',
  ].join('\n'))
  assert.deepEqual(all('a').map(node => [textOf(node), node.props.href, node.props.rel]), [
    ['link', 'https://example.org', 'noopener noreferrer'],
  ])
  assert.deepEqual(all('img').map(({ props }) => [props.src, props.alt, props.referrerPolicy]), [
    ['https://example.org/logo.png', 'Logo', 'no-referrer'],
  ])
  assert.match(textOf(all('article')[0]), /bad local/)
})

test('GitHub alerts identify their kind without leaking the marker', () => {
  const { all } = mount('# Title\n\n> [!NOTE]\n> Keep **this**\n', { readOnly: true })
  const [article] = all('article')
  const note = [...elements(article)].find(node => node.props.role === 'note')
  assert.match(textOf(note), /^NOTE\s*Keep this$/)
  assert.doesNotMatch(textOf(article), /\[!NOTE\]/)
})

const source = 'Hello world\n'
const comment = makeComment(source, 'world', 'Keep this word')

test('clicking the marked quote opens its comment for editing and closing hides it', () => {
  let saved
  const { all, click, button, enter } = mount(source, { comments: [comment], onChange: items => { saved = items } })
  assert.deepEqual(all('mark').map(node => [textOf(node), node.props.title]), [['world', 'Keep this word']])
  assert.deepEqual(all('textarea'), [])
  click(all('mark')[0])
  assert.deepEqual(all('textarea').map(node => node.props.value), ['Keep this word'])
  enter('Update this word')
  assert.deepEqual(saved, [{ ...comment, body: 'Update this word' }])
  click(button('closeBubble'))
  assert.deepEqual(all('textarea'), [])
})

test('the comments panel exposes saved feedback but no editing controls in read-only mode', () => {
  const { all, click, button, text } = mount(source, { comments: [comment], readOnly: true })
  const toggle = () => button('1 commentOne')
  assert.equal(toggle().props['aria-expanded'], false)
  click(toggle())
  assert.equal(toggle().props['aria-expanded'], true)
  assert.match(text(), /Keep this word/)
  assert.deepEqual(all('textarea'), [])
  assert.equal(button('remove'), undefined)
  assert.equal(button('commentBlock'), undefined)
  click(toggle())
  assert.equal(toggle().props['aria-expanded'], false)
  assert.doesNotMatch(text(), /Keep this word/)
})

test('block comments reject whitespace and submit a trimmed note anchored to the selected block', () => {
  let saved
  const { all, click, button, enter } = mount(source, { onChange: items => { saved = items } })
  click(button('commentBlock'))
  enter('   ')
  assert.equal(button('comment').props.disabled, true)
  enter('  Looks good  ')
  click(button('comment'))
  assert.deepEqual(saved.map(({ body, quote, status, range }) => [body, quote, status, range.start, range.end]), [
    ['Looks good', 'Hello world', 'open', 0, 11],
  ])
  assert.deepEqual(all('textarea'), [])
})
