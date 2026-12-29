export function ensureStyleSheet(id, css) {
  if (typeof document === 'undefined' || !document.head) return
  const selector = `style[data-meteo-style="${id}"]`
  let element = document.head.querySelector(selector)
  if (!element) {
    element = document.createElement('style')
    element.dataset.meteoStyle = id
    document.head.appendChild(element)
  }
  if (element.textContent !== css) element.textContent = css
}

export function useStyleSheet(React, id, css) {
  React.useEffect(() => {
    ensureStyleSheet(id, css)
  }, [id, css])
}
