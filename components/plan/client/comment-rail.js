// Pack in source order. Once a row fills, later pins must also clear its overflow rows.
export function packPins(centers, columns, size, gap) {
  const step = size + gap
  let top = -step
  let column = 0
  const positions = centers.map(center => {
    const desired = Math.max(0, center - size / 2)
    if (column === columns || desired >= top + size / 2) {
      top = Math.max(desired, top + step)
      column = 0
    }
    const left = column * step
    column++
    return { top, left }
  })
  return { positions, height: top + size }
}

function measure(rail) {
  const content = rail.parentElement.firstElementChild
  const bounds = rail.getBoundingClientRect()
  const pins = [...rail.children]
  const size = pins[0].offsetWidth
  const gap = parseFloat(getComputedStyle(rail).columnGap)
  const columns = Math.round((rail.clientWidth + gap) / (size + gap))
  const centers = pins.map(pin => {
    const mark = content.querySelector(`mark[data-comments~="${pin.dataset.number}"]`)
    const line = mark?.getClientRects()[0]
    return line ? line.top + line.height / 2 - bounds.top : size / 2
  })
  const { positions, height } = packPins(centers, columns, size, gap)
  return () => {
    rail.style.height = `${height}px`
    pins.forEach((pin, i) => {
      pin.style.top = `${positions[i].top}px`
      pin.style.left = `${positions[i].left}px`
    })
  }
}

export function observeRails(paper) {
  const rails = [...paper.querySelectorAll('.mp-comment-rail')]
  if (!rails.length) return
  function layout() {
    // Read all line boxes before changing any of the grid rows.
    const updates = rails.map(measure)
    for (const apply of updates) apply()
  }
  layout()
  const observer = new ResizeObserver(layout)
  observer.observe(paper)
  for (const rail of rails) observer.observe(rail.parentElement.firstElementChild)
  const fonts = paper.ownerDocument.fonts
  fonts.addEventListener('loadingdone', layout)
  return () => {
    observer.disconnect()
    fonts.removeEventListener('loadingdone', layout)
  }
}
