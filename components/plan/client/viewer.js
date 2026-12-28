import { anchorAt } from '../protocol.js'
import { locate, parseMarkdown, reanchor } from './anchors.js'

const tags = {
  root: 'div', paragraph: 'p', emphasis: 'em', strong: 'strong', delete: 'del', blockquote: 'blockquote',
  listItem: 'li', tableRow: 'tr', tableCell: 'td', link: 'span', linkReference: 'span',
}

function sourceLines(source) {
  let start = 0
  return source.split('\n').map((value, index) => {
    const line = { type: 'text', value, line: index + 1, offsets: Array.from({ length: value.length + 1 }, (_, i) => start + i) }
    start += value.length + 1
    return line
  })
}

export function createViewer(React) {
  const { createElement: h, useMemo, useRef, useState, useEffect } = React
  return function Viewer({ source, planRef, comments, onChange, onQuote, t, readOnly, previous = [] }) {
    const tree = useMemo(() => parseMarkdown(source), [source])
    const lines = useMemo(() => sourceLines(source), [source])
    const runs = useRef(new WeakMap())
    const article = useRef(null)
    const inputs = useRef(new Map())
    const [raw, setRaw] = useState(false)
    const [target, setTarget] = useState(null)
    const [selected, select] = useState(null)
    const [notice, notify] = useState('')
    const [editing, edit] = useState(null)
    const [first, from] = useState('1')
    const [last, to] = useState('1')
    const button = (key, onClick, props) => h('button', { type: 'button', onClick, ...props }, t(key))

    useEffect(() => {
      if (editing) inputs.current.get(editing)?.focus()
    }, [editing])
    useEffect(() => {
      if (!target) return
      const line = article.current.querySelector(`[data-line="${target.startLine}"]`)
      line?.scrollIntoView({ block: 'center' })
      line?.focus({ preventScroll: true })
      setTarget(null)
    }, [target])

    function pick(event) {
      if (readOnly || event.key === 'Escape') return
      const selection = article.current.ownerDocument.getSelection()
      if (!selection || selection.isCollapsed) return
      const anchor = locate(article.current, selection, source, runs.current)
      select(anchor)
      notify(anchor ? '' : t('useLines'))
    }

    function selectLines() {
      const a = lines[Number(first) - 1]
      const b = lines[Number(last) - 1]
      if (!a || !b || a.offsets[0] >= b.offsets.at(-1)) {
        select(null)
        notify(t('invalidLines'))
        return
      }
      select(anchorAt(source, a.offsets[0], b.offsets.at(-1)))
      notify('')
    }

    function add(anchor, body = '') {
      const id = crypto.randomUUID()
      onChange([...comments, { id, ref: planRef, ...anchor, body }])
      edit(id)
      select(null)
      notify('')
    }

    function renderText(node) {
      const { value, offsets } = node
      if (!offsets) return value
      const points = [0]
      for (const { range } of comments) {
        if (range.end <= offsets[0] || range.start >= offsets.at(-1)) continue
        for (const edge of [range.start, range.end]) {
          const i = offsets.findIndex(offset => offset !== null && offset >= edge)
          if (i > 0 && i < value.length) points.push(i)
        }
      }
      points.sort((a, b) => a - b)
      return points.map((start, i) => {
        const end = points[i + 1] ?? value.length
        if (start === end) return null
        const hits = comments.filter(({ range }) => range.start < offsets[end] && range.end > offsets[start])
        return h(hits.length ? 'mark' : 'span', {
          key: start, ref: el => { if (el) runs.current.set(el, { offsets, from: start }) },
          title: hits.map(item => item.body).join('\n'),
        }, value.slice(start, end))
      })
    }

    function render(node, key) {
      switch (node.type) {
        case 'text': return h('span', { key }, renderText(node))
        case 'inlineCode': return h('code', { key }, renderText(node))
        case 'code': return h('pre', { key }, h('code', null, renderText(node)))
        case 'break': return h('br', { key })
        case 'thematicBreak': return h('hr', { key })
        case 'image': case 'imageReference': return h('span', { key }, node.alt)
        case 'html': return h('code', { key }, node.value)
        case 'table': return h('table', { key }, h('tbody', null, node.children.map(render)))
        case 'heading': return h(`h${node.depth}`, { key }, node.children.map(render))
        case 'list': return h(node.ordered ? 'ol' : 'ul', { key, start: node.start }, node.children.map(render))
        default: return node.children ? h(tags[node.type] ?? 'span', { key }, node.children.map(render)) : null
      }
    }

    function commentCard(comment) {
      const { id, range, quote, body } = comment
      return h('div', { className: 'mp-comment', key: id },
        h('button', { type: 'button', title: quote, onClick: () => { setRaw(true); setTarget(range) } },
          `L${range.startLine}:${range.startColumn} · ${quote.slice(0, 60)}`),
        readOnly ? h('p', null, body) : h('textarea', {
          ref: el => { if (el) inputs.current.set(id, el); else inputs.current.delete(id) },
          'aria-label': `${t('comment')} L${range.startLine}:${range.startColumn}`, 'aria-invalid': !body.trim(),
          value: body, placeholder: t('comment'), rows: 2,
          onChange: event => onChange(comments.map(item => item.id === id ? { ...item, body: event.target.value } : item)),
        }),
        !readOnly && button('remove', () => { onChange(comments.filter(item => item.id !== id)); article.current.focus() }))
    }

    const lineBox = (label, value, set) => h('label', null, t(label), ' ', h('input', {
      type: 'number', min: 1, max: lines.length, value, onChange: event => set(event.target.value),
    }))
    function closeSelection() {
      select(null)
      notify('')
      article.current.focus()
    }

    return h('section', { onKeyDown: event => {
      if (event.key === 'Escape' && selected && !readOnly && !event.nativeEvent.isComposing) {
        event.preventDefault()
        closeSelection()
      }
    } },
      h('div', { className: 'mp-row' }, button(raw ? 'rendered' : 'source', () => setRaw(!raw)),
        !readOnly && lineBox('from', first, from), !readOnly && lineBox('to', last, to),
        !readOnly && button('selectLines', selectLines)),
      !readOnly && !selected && h('small', null, t('selectionHint')),
      h('article', { ref: article, className: 'mp-paper', tabIndex: 0, onMouseUp: pick, onKeyUp: pick, onTouchEnd: pick },
        raw ? lines.map(line => h('div', { key: line.line, 'data-line': line.line, tabIndex: -1 }, renderText(line))) : render(tree, 0)),
      selected && !readOnly && h('div', { className: 'mp-selection' },
        h('strong', null, `${t('excerpt')} L${selected.range.startLine}–L${selected.range.endLine}`),
        h('pre', null, selected.quote), h('div', { className: 'mp-row' },
        button('comment', () => add(selected)),
        button('quote', () => { notify(t(onQuote(selected.quote) ? 'quoted' : 'quoteFailed')) }),
        button('close', closeSelection))),
      notice && h('p', { role: 'status' }, notice),
      comments.map(commentCard),
      previous.map(comment => {
        const match = reanchor(comment, source)
        return h('div', { key: comment.id, className: 'mp-comment' },
          h('small', null, `L${comment.range.startLine} → `, match ? `L${match.range.startLine}` : t('orphan')),
          h('blockquote', null, comment.quote), h('p', null, comment.body),
          match && button('migrate', () => add(match, comment.body)),
          selected && button('rebind', () => add(selected, comment.body)))
      }))
  }
}
