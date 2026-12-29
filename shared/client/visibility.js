export function watchPageVisibility(onVisible) {
  const notify = () => {
    if (typeof document !== 'undefined' && (document.hidden || document.visibilityState === 'hidden')) return
    onVisible()
  }
  if (typeof window !== 'undefined') window.addEventListener('focus', notify)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', notify)
  return () => {
    if (typeof window !== 'undefined') window.removeEventListener('focus', notify)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', notify)
  }
}
