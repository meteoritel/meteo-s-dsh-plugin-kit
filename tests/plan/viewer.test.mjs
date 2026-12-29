import assert from 'node:assert/strict'
import test from 'node:test'
import { packPins } from '../../components/plan/client/comment-rail.js'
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
  const layoutEffects = []
  const attached = []
  const actions = []
  let cursor = 0
  const Viewer = createViewer({
    createElement,
    useMemo: fn => fn(),
    useRef: value => states[cursor++] ??= { current: value },
    useEffect() {},
    useLayoutEffect(effect, deps) {
      const index = cursor++
      const previous = states[index]
      if (!previous || deps.some((value, i) => value !== previous[i])) layoutEffects.push(effect)
      states[index] = deps
    },
    useState(initial) {
      const index = cursor++
      if (!(index in states)) states[index] = initial
      return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
    },
  })
  const props = { source, comments: [], t: key => key, ...options }
  function focusHandle(node) {
    return {
      ownerDocument: { getSelection: () => null },
      querySelectorAll: () => [],
      querySelector(selector) {
        const match = [...elements(node)].find(({ type, props }) => {
          if (selector === 'mark[data-active="true"]') return type === 'mark' && props['data-active']
          if (selector === '.mp-comment-pin[aria-pressed="true"]') return props.className === 'mp-comment-pin' && props['aria-pressed']
          if (selector === 'textarea') return type === 'textarea'
          assert.fail('Unexpected selector: ' + selector)
        })
        return match ? focusHandle(match) : null
      },
      scrollIntoView: options => actions.push(['scroll', node, options]),
      focus: options => actions.push(['focus', node, options]),
    }
  }
  function draw() {
    cursor = 0
    const next = [...elements(Viewer(props))]
    for (const ref of attached.splice(0)) ref.current = null
    for (const node of next) {
      const ref = node.props.ref
      if (!ref || typeof ref === 'function') continue
      ref.current = focusHandle(node)
      attached.push(ref)
    }
    for (const effect of layoutEffects.splice(0)) effect()
    return next
  }
  let nodes = draw()
  const all = type => nodes.filter(node => node.type === type)
  const button = name => all('button').find(node => (node.props['aria-label'] ?? textOf(node)) === name)
  return {
    all, button, actions,
    pins: () => all('button').filter(node => node.props.className === 'mp-comment-pin'),
    text: () => textOf(nodes[0]),
    click(node, link = null) {
      assert.notEqual(node.props.disabled, true)
      node.props.onClick({ stopPropagation() {}, currentTarget: { closest: selector => selector === 'a' ? link : null } })
      nodes = draw()
    },
    escape(isComposing = false) {
      let prevented = false
      nodes[0].props.onKeyDown({ key: 'Escape', nativeEvent: { isComposing }, preventDefault() { prevented = true } })
      nodes = draw()
      return prevented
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

test('one paragraph numbers notes by source position and switches focus without changing their creation order', () => {
  const source = 'First. Second. Third.'
  const comments = ['Third', 'Second', 'First'].map(word => makeComment(source, word, 'Note ' + word))
  const { pins, all, button, click, actions } = mount(source, { comments })
  assert.deepEqual(pins().map(({ props }) => [props['data-number'], props.title]), [
    [1, 'Note First'], [2, 'Note Second'], [3, 'Note Third'],
  ])
  assert.deepEqual(all('mark').map(node => [textOf(node), node.props['data-comments']]), [
    ['First', '1'], ['Second', '2'], ['Third', '3'],
  ])
  click(button('3 comments'))
  click(pins()[2])
  assert.equal(button('3 comments').props['aria-expanded'], false)
  assert.deepEqual(all('textarea').map(node => node.props.value), ['Note Third'])
  assert.deepEqual(actions, [
    ['scroll', all('mark')[2], { block: 'nearest' }],
    ['scroll', all('article')[1], { block: 'start', container: 'nearest' }],
    ['scroll', all('textarea')[0], { block: 'nearest' }],
    ['focus', all('textarea')[0], { preventScroll: true }],
  ])
  click(pins()[0])
  assert.deepEqual(pins().map(node => node.props['aria-pressed']), [true, false, false])
  assert.deepEqual(all('mark').map(node => node.props['data-active']), [true, false, false])
  assert.deepEqual(all('textarea').map(node => node.props.value), ['Note First'])
  assert.equal(actions.at(-1)[1], all('textarea')[0])
  assert.deepEqual(comments.map(item => item.quote), ['Third', 'Second', 'First'])
})

test('clicking an overlap cycles through all matching notes and continues from a directly selected pin', () => {
  const source = 'Alpha beta gamma'
  const comments = [
    makeComment(source, 'Alpha beta', 'A'), makeComment(source, 'Alpha beta', 'B'),
    makeComment(source, 'beta gamma', 'C'),
  ]
  const { pins, all, click } = mount(source, { comments })
  const overlap = () => all('mark').find(node => textOf(node) === 'beta')
  assert.equal(overlap().props['data-comments'], '1 2 3')
  assert.equal(overlap().props.title, 'A\nB\nC')
  for (const body of ['A', 'B', 'C', 'A']) {
    click(overlap())
    assert.deepEqual(all('textarea').map(node => node.props.value), [body])
    assert.deepEqual(pins().filter(node => node.props['aria-pressed']).map(node => node.props.title), [body])
  }
  click(pins()[2])
  assert.deepEqual(all('mark').filter(node => node.props['data-active']).map(textOf), ['beta', ' gamma'])
  click(overlap())
  assert.equal(all('textarea')[0].props.value, 'A')
})

test('a cross-block note has one start pin and highlights both blocks in preview and read-only source', () => {
  const source = 'First paragraph.\n\nSecond paragraph.'
  const comments = [makeComment(source, 'paragraph.\n\nSecond', 'Across blocks')]
  const { all, button, click, pins, actions, escape } = mount(source, { comments, readOnly: true })
  for (const mode of ['rendered', 'source']) {
    click(button(mode))
    assert.equal(pins().length, 1)
    const start = all('div').find(({ props }) => (props['data-source-line'] ?? props['data-line']) === 1)
    assert.ok([...elements(start)].includes(pins()[0]))
    click(pins()[0])
    assert.deepEqual(all('mark').filter(node => node.props['data-active']).map(textOf), ['paragraph.', 'Second'])
    assert.equal(all('textarea').length, 0)
    assert.match(textOf(all('article')[1]), /Across blocks/)
    assert.equal(actions.at(-3)[1], all('mark')[0])
    assert.deepEqual(actions.at(-1), ['focus', all('article')[1], { preventScroll: true }])
    const pin = pins()[0]
    assert.equal(escape(), true)
    assert.deepEqual(actions.slice(-2), [
      ['scroll', pin, { block: 'nearest' }], ['focus', pin, { preventScroll: true }],
    ])
    assert.equal(all('article').length, 1)
  }
})

test('a block without rendered text scrolls to its pin instead of an unrelated mark', () => {
  const source = 'Intro\n\n---'
  const comments = [makeComment(source, 'Intro', 'Text'), makeComment(source, '---', 'Divider')]
  const { pins, click, actions } = mount(source, { comments })
  click(pins()[1])
  assert.deepEqual(actions[0], ['scroll', pins()[1], { block: 'nearest' }])
})

test('Escape restores a pending draft and its selection for rebinding an orphan without a pin', () => {
  const orphan = { ...makeComment(source, 'Hello', 'Detached'), status: 'orphan' }
  let saved
  const { pins, all, button, click, enter, escape } = mount(source, {
    comments: [orphan, comment], onChange: items => { saved = items },
  })
  assert.deepEqual(all('mark').map(textOf), ['world'])
  assert.deepEqual(pins().map(node => node.props['data-number']), [1])
  click(button('commentBlock'))
  enter('Unfinished')
  click(pins()[0])
  assert.deepEqual(all('textarea').map(node => node.props.value), [comment.body])
  assert.equal(escape(true), false)
  assert.equal(pins()[0].props['aria-pressed'], true)
  assert.equal(escape(), true)
  assert.deepEqual(all('textarea').map(node => node.props.value), ['Unfinished'])
  click(button('2 comments'))
  click(button('rebind'))
  assert.equal(saved[0].id, orphan.id)
  assert.equal(saved[0].quote, 'Hello world')
  assert.equal(saved[0].status, 'open')
  assert.equal(saved[1], comment)
})

test('a marked link keeps its navigation while its pin opens the detail', () => {
  const source = '[Read more](https://example.org)'
  const comments = [makeComment(source, 'Read more', 'Link note')]
  const { pins, all, click } = mount(source, { comments })
  click(all('mark')[0], all('a')[0])
  assert.equal(pins()[0].props['aria-pressed'], false)
  click(pins()[0])
  assert.equal(all('textarea')[0].props.value, 'Link note')
})

test('32 notes on a single line fill the available columns in order and reserve the last row', () => {
  for (const columns of [1, 2, 3]) {
    const { positions, height } = packPins(Array(32).fill(13), columns, 22, 4)
    assert.equal(positions.length, 32)
    for (const [index, { top, left }] of positions.entries()) {
      assert.equal(top, 2 + Math.floor(index / columns) * 26)
      assert.equal(left, index % columns * 26)
    }
    assert.equal(height, positions.at(-1).top + 22)
  }
})

test('consecutive line centers stay aligned and wrapped anchors resume after overflow', () => {
  const centers = Array.from({ length: 32 }, (_, i) => 13.5 + i * 26)
  const { positions, height } = packPins(centers, 3, 22, 4)
  assert.deepEqual(positions.map(pin => pin.top + 11), centers)
  assert.equal(height, centers.at(-1) + 11)
  assert.deepEqual(packPins([13, 13, 13, 39, 117], 2, 22, 4), {
    positions: [
      { top: 2, left: 0 }, { top: 2, left: 26 },
      { top: 28, left: 0 }, { top: 28, left: 26 },
      { top: 106, left: 0 },
    ],
    height: 128,
  })
})
