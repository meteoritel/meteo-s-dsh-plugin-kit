import { anchorAt } from '../protocol.js'
import { locate, parseMarkdown } from './anchors.js'

const commentableBlocks = new Set(['heading', 'paragraph', 'code', 'thematicBreak', 'table'])
const safeLink = /^(https?:|mailto:)/i
const safeImage = /^https?:/i

function sourceLines(source) {
  let start = 0
  return source.split('\n').map((value, index) => {
    const line = { type: 'text', value, line: index + 1, offsets: Array.from({ length: value.length + 1 }, (_, i) => start + i) }
    start += value.length + 1
    return line
  })
}

function definitionsOf(tree) {
  const definitions = new Map()
  function visit(node) {
    if (node.type === 'definition') definitions.set(node.identifier, node)
    node.children?.forEach(visit)
  }
  visit(tree)
  return definitions
}

function safeHref(value) {
  return typeof value === 'string' && safeLink.test(value.trim()) ? value.trim() : null
}

function safeSource(value) {
  return typeof value === 'string' && safeImage.test(value.trim()) ? value.trim() : null
}

export function createViewer(React) {
  const { createElement: h, useMemo, useRef, useState, useEffect } = React
  return function Viewer({ source, comments, onChange, onQuote, t, readOnly, focusComments }) {
    const tree = useMemo(() => parseMarkdown(source), [source])
    const definitions = useMemo(() => definitionsOf(tree), [tree])
    const lines = useMemo(() => sourceLines(source), [source])
    const runs = useRef(new WeakMap())
    const article = useRef(null)
    const list = useRef(null)
    const located = comments.filter(item => item.status !== 'orphan')
    const inputs = useRef(new Map())
    const [raw, setRaw] = useState(false)
    const [target, setTarget] = useState(null)
    const [selected, select] = useState(null)
    const [notice, notify] = useState('')
    const [active, setActive] = useState(null)
    const [first, from] = useState('1')
    const [last, to] = useState('1')
    const button = (key, onClick, props = {}) => h('button', { type: 'button', ...props, onClick }, t(key))

    function nodeAnchor(node) {
      if (!node.position || !commentableBlocks.has(node.type)) return null
      const bom = source.startsWith('\uFEFF') ? 1 : 0
      const start = node.position.start.offset + bom
      const end = node.position.end.offset + bom
      try { return anchorAt(source, start, end) } catch { return null }
    }

    useEffect(() => {
      if (active) inputs.current.get(active)?.focus()
    }, [active])
    useEffect(() => {
      if (!focusComments || !list.current) return
      list.current.open = true
      list.current.scrollIntoView({ block: 'nearest' })
      list.current.querySelector('button')?.focus()
    }, [focusComments])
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

    function add(anchor) {
      const id = crypto.randomUUID()
      const now = new Date().toISOString()
      onChange([...comments, { id, ...anchor, body: '', status: 'open', createdAt: now, updatedAt: now }])
      setRaw(false)
      setActive(id)
      select(null)
      notify('')
    }

    function renderText(node) {
      const { value, offsets } = node
      if (!offsets) return value
      const points = [0]
      for (const { range } of located) {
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
        const hits = located.filter(({ range }) => range.start < offsets[end] && range.end > offsets[start])
        const props = { key: start, ref: el => { if (el) runs.current.set(el, { offsets, from: start }) } }
        if (hits.length) {
          props.title = hits.map(item => item.body).join('\n')
          if (!readOnly && !raw) {
            props.className = 'mp-comment-mark'
            props.onClick = event => {
              event.stopPropagation()
              const selection = article.current?.ownerDocument.getSelection()
              if (selection && !selection.isCollapsed) return
              setActive(current => {
                if (hits.length === 1) return hits[0].id === current ? null : hits[0].id
                return (hits.find(item => item.id !== current) ?? hits[0]).id
              })
            }
          }
        }
        return h(hits.length ? 'mark' : 'span', props, value.slice(start, end))
      })
    }

    function renderLink(url, key, children) {
      const href = safeHref(url)
      return href === null ? h('span', { key, className: 'mp-plain-link' }, children)
        : h('a', { key, href, target: '_blank', rel: 'noopener noreferrer' }, children)
    }

    function renderImage(url, key, alt, title) {
      const src = safeSource(url)
      const label = alt || title || ''
      if (src === null) return h('span', { key, className: 'mp-image-alt' }, label)
      return h('img', { key, className: 'mp-image', src, alt: label, title: title || undefined,
        loading: 'lazy', referrerPolicy: 'no-referrer' })
    }

    function renderTable(node, key) {
      const [head, ...body] = node.children
      const style = index => ['left', 'center', 'right'].includes(node.align?.[index]) ? { textAlign: node.align[index] } : undefined
      const cell = (tag, item, index, cellKey) => h(tag, { key: cellKey, style: style(index) },
        item.children.map((child, i) => renderNode(child, i)))
      return h('div', { key, className: 'mp-table-wrap' },
        h('table', null,
          head && h('thead', null, h('tr', null, head.children.map((item, i) => cell('th', item, i, i)))),
          body.length > 0 && h('tbody', null, body.map((row, r) => h('tr', { key: r },
            row.children.map((item, i) => cell('td', item, i, i)))))))
    }

    function renderNode(node, key) {
      const children = () => node.children?.map((child, i) => render(child, i)) ?? []
      switch (node.type) {
        case 'root': return children()
        case 'text': return renderText(node)
        case 'paragraph': return h('p', { key }, children())
        case 'heading': return h(`h${node.depth}`, { key }, children())
        case 'blockquote': return h('blockquote', { key }, children())
        case 'list': {
          const props = { key }
          if (node.ordered && node.start !== null && node.start !== undefined && node.start !== 1) props.start = node.start
          return h(node.ordered ? 'ol' : 'ul', props, children())
        }
        case 'listItem': {
          const task = typeof node.checked === 'boolean'
          return h('li', { key, className: task ? 'mp-task-item' : undefined },
            task && h('input', { key: 'task', type: 'checkbox', checked: node.checked, disabled: true, readOnly: true }), children())
        }
        case 'code':
          return h('pre', { key }, h('code', { className: node.lang ? `language-${node.lang}` : undefined }, renderText(node)))
        case 'inlineCode': return h('code', { key }, renderText(node))
        case 'emphasis': return h('em', { key }, children())
        case 'strong': return h('strong', { key }, children())
        case 'delete': return h('del', { key }, children())
        case 'break': return h('br', { key })
        case 'thematicBreak': return h('hr', { key })
        case 'link': return renderLink(node.url, key, children())
        case 'linkReference': return renderLink(definitions.get(node.identifier)?.url, key, children())
        case 'image': return renderImage(node.url, key, node.alt, node.title)
        case 'imageReference': {
          const definition = definitions.get(node.identifier)
          return renderImage(definition?.url, key, node.alt, definition?.title ?? node.title)
        }
        case 'table': return renderTable(node, key)
        case 'html': return h('span', { key, className: 'mp-raw-html' }, node.value)
        case 'definition': return null
        default:
          if (node.children) return h('span', { key }, children())
          return node.value === undefined ? null : h('span', { key }, String(node.value))
      }
    }

    const claimed = new Set()

    function commentCard(comment, floating) {
      const { id, range, quote, body } = comment
      const orphan = comment.status === 'orphan'
      return h('article', { className: floating ? 'mp-comment mp-comment-bubble' : 'mp-comment', key: id },
        h('div', { className: 'mp-comment-head' },
          orphan ? h('strong', { role: 'alert' }, t('orphan')) : h('button', { type: 'button', className: 'mp-comment-anchor', title: quote,
            onClick: () => { setActive(null); setRaw(true); setTarget(range) } },
            `L${range.startLine}:${range.startColumn} · ${quote.slice(0, 60)}`),
          !readOnly && h('button', { type: 'button', className: 'mp-comment-remove', onClick: () => {
            onChange(comments.filter(item => item.id !== id)); setActive(null); article.current?.focus()
          } }, t('remove')),
          floating && h('button', { type: 'button', className: 'mp-comment-close', 'aria-label': t('closeBubble'),
            title: t('closeBubble'), onClick: () => { setActive(null); article.current?.focus() } }, '×')),
        orphan && h('blockquote', null, quote),
        orphan && !readOnly && selected && button('rebind', () => {
          onChange(comments.map(item => item.id === id ? { ...item, ...selected, status: 'open' } : item))
          select(null)
        }),
        readOnly ? h('p', null, body) : h('textarea', {
          className: 'mp-comment-input',
          maxLength: 2000,
          ref: el => {
            if (!floating && claimed.has(id)) return
            if (el) inputs.current.set(id, el)
            else inputs.current.delete(id)
          },
          'aria-label': `${t('comment')} L${range.startLine}:${range.startColumn}`, 'aria-invalid': !body.trim(),
          value: body, placeholder: t('comment'), rows: 2,
          onChange: event => onChange(comments.map(item => item.id === id ? { ...item, body: event.target.value } : item)),
        }))
    }

    function render(node, key) {
      const content = renderNode(node, key)
      const anchor = nodeAnchor(node)
      if (!anchor) return content
      const inlineComments = located.filter(comment => {
        if (claimed.has(comment.id)) return false
        const overlaps = comment.range.start < anchor.range.end && comment.range.end > anchor.range.start
        if (overlaps) claimed.add(comment.id)
        return overlaps
      })
      return h('div', { key, className: 'mp-block', 'data-source-line': anchor.range.startLine },
        content,
        !readOnly && button('commentBlock', () => add(anchor), {
          className: 'mp-block-comment', 'aria-label': t('commentBlock'),
        }),
        !readOnly && inlineComments.some(comment => comment.id === active) &&
          h('div', { className: 'mp-comment-float' }, commentCard(inlineComments.find(comment => comment.id === active), true)))
    }

    const lineBox = (label, value, set) => h('label', null, t(label), ' ', h('input', {
      type: 'number', min: 1, max: lines.length, value, onChange: event => set(event.target.value),
    }))
    function closeSelection() {
      select(null)
      notify('')
      article.current?.focus()
    }

    const rendered = raw
      ? lines.map(line => h('div', { key: line.line, className: 'mp-source-line', 'data-line': line.line, tabIndex: -1 }, renderText(line)))
      : tree.children.map((node, i) => render(node, i))

    return h('section', { className: 'mp-viewer', onKeyDown: event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        if (selected && !readOnly) {
          event.preventDefault()
          closeSelection()
        } else if (active) {
          event.preventDefault()
          setActive(null)
        }
      }
    } },
      h('div', { className: 'mp-toolbar' },
        h('div', { className: 'mp-view-switch', role: 'group', 'aria-label': t('rendered') },
          button('rendered', () => { setActive(null); setRaw(false) },
            { className: raw ? 'mp-tool-button' : 'mp-tool-button mp-active', 'aria-pressed': !raw }),
          button('source', () => { setActive(null); setRaw(true) },
            { className: raw ? 'mp-tool-button mp-active' : 'mp-tool-button', 'aria-pressed': raw })),
        !readOnly && h('details', { className: 'mp-line-picker' },
          h('summary', null, t('selectLines')),
          h('div', { className: 'mp-line-controls' },
            lineBox('from', first, from), lineBox('to', last, to),
            button('selectLines', selectLines, { className: 'mp-tool-button' }))),
        !readOnly && !selected && h('span', { className: 'mp-toolbar-hint' }, t('selectionHint'))),
      h('article', { ref: article, className: raw ? 'mp-paper mp-source' : 'mp-paper mp-markdown', tabIndex: 0,
        onMouseUp: pick, onKeyUp: pick, onTouchEnd: pick }, rendered),
      selected && !readOnly && h('div', { className: 'mp-selection' },
        h('strong', null, `${t('excerpt')} L${selected.range.startLine}–L${selected.range.endLine}`),
        h('pre', null, selected.quote), h('div', { className: 'mp-selection-actions' },
        button('comment', () => add(selected)),
        button('quote', () => { notify(t(onQuote(selected.quote) ? 'quoted' : 'quoteFailed')) }),
        button('close', closeSelection))),
      notice && h('p', { role: 'status' }, notice),
      comments.length > 0 && h('details', { className: 'mp-comments', ref: list,
        open: comments.some(item => item.status === 'orphan' || !claimed.has(item.id)) || undefined },
        h('summary', null, `${comments.length} ${t(comments.length === 1 ? 'commentOne' : 'comments')}`),
        comments.map(item => commentCard(item, false))))
  }
}
