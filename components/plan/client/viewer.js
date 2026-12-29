import { anchorAt, PLAN_LIMITS } from '../protocol.js'
import { locate, parseMarkdown } from './anchors.js'

const commentableBlocks = new Set(['heading', 'paragraph', 'code', 'thematicBreak', 'table'])
const safeLink = /^(https?:|mailto:)/i
const safeImage = /^https?:/i
const alertPattern = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i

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

function alertOf(node) {
  const paragraph = node.children?.[0]
  const lead = paragraph?.type === 'paragraph' ? paragraph.children?.[0] : null
  if (lead?.type !== 'text') return null
  const match = alertPattern.exec(lead.value)
  if (!match) return null
  return { kind: match[1].toLowerCase(), length: match[0].length, paragraph, lead }
}

export function createViewer(React) {
  const { createElement: h, useMemo, useRef, useState, useEffect } = React
  return function Viewer({ source, comments, onChange, onQuote, t, readOnly, toolbarEnd }) {
    const tree = useMemo(() => parseMarkdown(source), [source])
    const definitions = useMemo(() => definitionsOf(tree), [tree])
    const lines = useMemo(() => sourceLines(source), [source])
    const runs = useRef(new WeakMap())
    const article = useRef(null)
    const composerInput = useRef(null)
    const located = comments.filter(item => item.status !== 'orphan')
    const inputs = useRef(new Map())
    const [raw, setRaw] = useState(false)
    const [target, setTarget] = useState(null)
    const [selected, select] = useState(null)
    const [spot, setSpot] = useState(null)
    const [draft, setDraft] = useState('')
    const [notice, notify] = useState('')
    const [active, setActive] = useState(null)
    const [commentsOpen, setCommentsOpen] = useState(false)
    const button = (key, onClick, props = {}) => h('button', { type: 'button', ...props, onClick }, t(key))

    function nodeAnchor(node) {
      if (!node.position || !commentableBlocks.has(node.type)) return null
      const bom = source.startsWith('\uFEFF') ? 1 : 0
      const start = node.position.start.offset + bom
      const end = node.position.end.offset + bom
      try { return anchorAt(source, start, end) } catch { return null }
    }

    function anchorSpot(rect) {
      const paper = article.current
      const viewer = paper?.parentElement
      if (!rect || !paper || !viewer || typeof viewer.getBoundingClientRect !== 'function') return null
      const bounds = viewer.getBoundingClientRect()
      const width = Math.min(340, Math.max(240, bounds.width - 16))
      const left = Math.min(Math.max(8, rect.left - bounds.left), Math.max(8, bounds.width - width - 8))
      return { top: Math.max(8, rect.bottom - bounds.top + 8), left, width }
    }

    function startComment(anchor, rect) {
      select(anchor)
      setSpot(anchorSpot(rect))
      setDraft('')
      notify('')
    }

    function closeSelection() {
      select(null)
      setSpot(null)
      setDraft('')
      notify('')
      article.current?.focus()
    }

    useEffect(() => {
      if (active) inputs.current.get(active)?.focus()
    }, [active])
    useEffect(() => {
      if (selected) composerInput.current?.focus()
    }, [selected])
    useEffect(() => {
      if (!notice) return
      const timer = setTimeout(() => notify(''), 2600)
      return () => clearTimeout(timer)
    }, [notice])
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
      const rect = selection.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null
      const anchor = locate(article.current, selection, source, runs.current)
      if (anchor) startComment(anchor, rect)
      else {
        select(null)
        setSpot(null)
        notify(t('useLines'))
      }
    }

    function submitComment() {
      const body = draft.trim()
      if (!selected || !body) return
      const id = crypto.randomUUID()
      const now = new Date().toISOString()
      onChange([...comments, { id, ...selected, body, status: 'open', createdAt: now, updatedAt: now }])
      setRaw(false)
      closeSelection()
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

    function renderAlert(node, key, alert) {
      const { kind, length, paragraph, lead } = alert
      const rest = [{ ...lead, value: lead.value.slice(length), offsets: lead.offsets?.slice(length) ?? null }, ...paragraph.children.slice(1)]
      const blocks = [...(rest[0].value ? [{ ...paragraph, children: rest }] : [{ ...paragraph, children: rest.slice(1) }].filter(item => item.children.length)),
        ...node.children.slice(1)]
      return h('div', { key, className: `mp-alert mp-alert-${kind}`, role: 'note' },
        h('div', { className: 'mp-alert-label' }, kind.toUpperCase()),
        h('div', { className: 'mp-alert-body' }, blocks.map((child, i) => renderNode(child, i))))
    }

    function renderNode(node, key) {
      const children = () => node.children?.map((child, i) => render(child, i)) ?? []
      switch (node.type) {
        case 'root': return children()
        case 'text': return renderText(node)
        case 'paragraph': return h('p', { key }, children())
        case 'heading': return h(`h${node.depth}`, { key }, children())
        case 'blockquote': {
          const alert = alertOf(node)
          return alert ? renderAlert(node, key, alert) : h('blockquote', { key }, children())
        }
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
          closeSelection()
        }),
        readOnly ? h('p', null, body) : h('textarea', {
          className: 'mp-comment-input',
          maxLength: PLAN_LIMITS.maxTextLength,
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
        !readOnly && h('button', {
          type: 'button', className: 'mp-block-comment', 'aria-label': t('commentBlock'), title: t('commentBlock'),
          onClick: event => {
            const bounds = event.currentTarget.closest('.mp-block')?.getBoundingClientRect()
            startComment(anchor, bounds)
          },
        }, '+'),
        !readOnly && inlineComments.some(comment => comment.id === active) &&
          h('div', { className: 'mp-comment-float' }, commentCard(inlineComments.find(comment => comment.id === active), true)))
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
        toolbarEnd && h('div', { className: 'mp-toolbar-extra' }, toolbarEnd)),
      h('article', { ref: article, className: raw ? 'mp-paper mp-source' : 'mp-paper mp-markdown', tabIndex: 0,
        onMouseUp: pick, onKeyUp: pick, onTouchEnd: pick }, rendered),
      selected && !readOnly && h('div', { className: 'mp-comment-composer', style: spot ?? undefined },
        h('div', { className: 'mp-composer-quote' }, selected.quote),
        h('div', { className: 'mp-composer-box' },
          h('textarea', { ref: composerInput, className: 'mp-comment-input', maxLength: PLAN_LIMITS.maxTextLength, rows: 2,
            'aria-label': t('comment'), placeholder: t('comment'), value: draft,
            onChange: event => setDraft(event.target.value) })),
        h('div', { className: 'mp-composer-actions' },
          h('button', { type: 'button', className: 'mp-text-button mp-composer-quote-action', onClick: () => {
            notify(t(onQuote(selected.quote) ? 'quoted' : 'quoteFailed'))
          } }, t('quote')),
          h('button', { type: 'button', className: 'mp-text-button', onClick: closeSelection }, t('close')),
          h('button', { type: 'button', className: 'mp-button mp-button-primary mp-composer-submit', disabled: !draft.trim(),
            onClick: submitComment }, t('comment')))),
      notice && h('p', { role: 'status', className: 'mp-toast' }, notice),
      comments.length > 0 && h('div', { className: 'mp-comments' },
        h('button', { type: 'button', className: 'mp-comments-toggle', 'aria-expanded': commentsOpen,
          onClick: () => setCommentsOpen(open => !open) },
          `${comments.length} ${t(comments.length === 1 ? 'commentOne' : 'comments')}`),
        commentsOpen && h('div', { className: 'mp-comments-list' },
          comments.map(item => commentCard(item, false)))))
  }
}
