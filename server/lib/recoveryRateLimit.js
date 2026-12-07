const WINDOW_MS = 15 * 60 * 1000
const MAX_REQUESTS_PER_WINDOW = 10
const LOCK_THRESHOLD_FAILURES = 5
const LOCK_DURATION_MS = 15 * 60 * 1000

const attemptsStore = new Map()

function getIp(req) {
  const xff = req.headers['x-forwarded-for']
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim()
  }
  return req.ip || req.socket?.remoteAddress || 'unknown'
}

function buildKeys(req, email) {
  const ip = getIp(req)
  const cleanEmail = String(email || '').trim().toLowerCase()
  const keys = [`ip:${ip}`]
  if (cleanEmail) {
    keys.push(`email:${cleanEmail}`)
    keys.push(`pair:${cleanEmail}|${ip}`)
  }
  return keys
}

function isActiveWindow(row, nowMs) {
  if (!row) return false
  return nowMs - row.windowStart < WINDOW_MS
}

export function pruneRecoveryAttempts() {
  const nowMs = Date.now()
  const cutoffMs = nowMs - 24 * 60 * 60 * 1000
  for (const [key, row] of attemptsStore.entries()) {
    const lockedUntil = row.lockedUntil || 0
    if (lockedUntil <= nowMs && row.updatedAt < cutoffMs) {
      attemptsStore.delete(key)
    }
  }
}

export async function checkRecoveryRateLimit(req, email) {
  const keys = buildKeys(req, email)
  const nowMs = Date.now()

  for (const key of keys) {
    const row = attemptsStore.get(key)
    if (row?.lockedUntil && row.lockedUntil > nowMs) {
      const retryAfterSec = Math.max(1, Math.ceil((row.lockedUntil - nowMs) / 1000))
      return {
        blocked: true,
        retryAfterSec,
        error: `Too many recovery attempts. Please wait ${Math.ceil(retryAfterSec / 60)} minute(s) before trying again.`,
      }
    }
  }

  for (const key of keys) {
    const existing = attemptsStore.get(key)
    if (!existing) {
      attemptsStore.set(key, {
        requestCount: 1,
        failedCount: 0,
        windowStart: nowMs,
        lockedUntil: null,
        updatedAt: nowMs,
      })
      continue
    }

    const active = isActiveWindow(existing, nowMs)
    const nextReqCount = active ? existing.requestCount + 1 : 1
    if (nextReqCount > MAX_REQUESTS_PER_WINDOW) {
      const lockedUntil = nowMs + LOCK_DURATION_MS
      attemptsStore.set(key, {
        ...existing,
        requestCount: nextReqCount,
        lockedUntil,
        updatedAt: nowMs,
      })
      return {
        blocked: true,
        retryAfterSec: Math.ceil(LOCK_DURATION_MS / 1000),
        error: 'Too many recovery attempts from this device or account. Please try again in 15 minutes.',
      }
    }

    attemptsStore.set(key, {
      ...existing,
      requestCount: nextReqCount,
      failedCount: active ? existing.failedCount : 0,
      windowStart: active ? existing.windowStart : nowMs,
      lockedUntil: null,
      updatedAt: nowMs,
    })
  }

  return { blocked: false }
}

export async function recordRecoveryFailure(req, email) {
  const keys = buildKeys(req, email)
  const nowMs = Date.now()
  let maxFailures = 0

  for (const key of keys) {
    const existing = attemptsStore.get(key)
    const active = isActiveWindow(existing, nowMs)
    const nextFailed = active ? existing.failedCount + 1 : 1
    maxFailures = Math.max(maxFailures, nextFailed)
    const shouldLock = nextFailed >= LOCK_THRESHOLD_FAILURES

    attemptsStore.set(key, {
      requestCount: active ? existing.requestCount : 1,
      failedCount: nextFailed,
      windowStart: active ? existing.windowStart : nowMs,
      lockedUntil: shouldLock ? nowMs + LOCK_DURATION_MS : existing?.lockedUntil || null,
      updatedAt: nowMs,
    })
  }

  if (maxFailures >= LOCK_THRESHOLD_FAILURES) {
    return {
      locked: true,
      retryAfterSec: Math.ceil(LOCK_DURATION_MS / 1000),
      attemptsRemaining: 0,
    }
  }

  return {
    locked: false,
    attemptsRemaining: Math.max(0, LOCK_THRESHOLD_FAILURES - maxFailures),
  }
}

export async function clearRecoveryFailures(email) {
  const cleanEmail = String(email || '').trim().toLowerCase()
  if (!cleanEmail) return
  for (const key of attemptsStore.keys()) {
    if (key === `email:${cleanEmail}` || key.startsWith(`pair:${cleanEmail}|`)) {
      attemptsStore.delete(key)
    }
  }
}
