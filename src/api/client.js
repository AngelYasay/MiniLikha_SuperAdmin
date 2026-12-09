const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '')
const TOKEN_KEY = 'ml-auth-token'

let unauthorizedHandler = null

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn
}

export function getAuthToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

export function setAuthToken(token) {
  try {
    localStorage.removeItem(TOKEN_KEY)
    if (token) sessionStorage.setItem(TOKEN_KEY, token)
    else sessionStorage.removeItem(TOKEN_KEY)
  } catch {}
}

export function clearAuthToken() {
  setAuthToken('')
}

export async function apiFetch(path, options = {}) {
  const token = getAuthToken()
  const headers = { ...(options.headers || {}) }

  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData
  if (!isFormData && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json'
  }
  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), options.timeoutMs || 60000) : null

  let res
  try {
    res = await fetch(`${API_BASE}${path.startsWith('/') ? path : `/${path}`}`, {
      ...options,
      signal: options.signal || controller?.signal,
      headers,
      body: isFormData || typeof options.body === 'string' || options.body == null
        ? options.body
        : JSON.stringify(options.body),
    })
  } catch (networkErr) {
    if (options.signal?.aborted) {
      throw networkErr
    }
    if (networkErr?.name === 'AbortError') {
      throw new Error('Request timed out. Please try again.')
    }
    throw new Error(networkErr?.message || 'Unable to reach API server.')
  } finally {
    if (timer) clearTimeout(timer)
  }

  let data = null
  const text = await res.text()
  if (text) {
    try { data = JSON.parse(text) } catch { data = { error: text } }
  }

  if (!res.ok) {
    if (res.status === 401 && !options.skipUnauthorized) {
      clearAuthToken()
      unauthorizedHandler?.()
    }
    const err = new Error(data?.error || res.statusText || 'Request failed')
    err.status = res.status
    err.details = data?.details
    throw err
  }

  return data
}
