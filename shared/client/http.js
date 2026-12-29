export async function postJson(apiPath, payload, { signal } = {}) {
  const base = typeof document !== 'undefined' && typeof document.baseURI === 'string'
    ? document.baseURI
    : undefined
  const relative = apiPath.startsWith('/') ? apiPath.slice(1) : apiPath
  const url = base ? new URL(relative, base) : apiPath
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })

  let body
  try {
    body = JSON.parse(await response.text())
  } catch {
    throw Object.assign(new Error(`Invalid JSON response (${response.status})`), {
      code: 'request',
      status: response.status,
    })
  }

  if (!response.ok || !body || !Object.hasOwn(body, 'result')) {
    const code = body?.error?.code || 'request'
    const message = body?.error?.message || `Request failed (${response.status})`
    const error = Object.assign(new Error(message), { code, status: response.status })
    if (body && Object.hasOwn(body, 'latest')) error.latest = body.latest
    throw error
  }
  return body.result
}
