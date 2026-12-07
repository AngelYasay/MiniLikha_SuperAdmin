import jwt from 'jsonwebtoken'
import { getInternalAppSettingByKey } from '../lib/internalDb.js'
import { parseSessionTimeoutSeconds } from '../utils/helpers.js'

let cachedTimeoutSec = 1800
let cachedTimeoutAt = 0
const activeSessions = new Map()
const revokedSessions = new Map()

export function registerSession(sid, ttlSec) {
  if (!sid) return
  const nowMs = Date.now()
  const timeoutMs = Math.max(60, Number(ttlSec) || 1800) * 1000
  revokedSessions.delete(sid)
  activeSessions.set(sid, {
    lastActiveAt: nowMs,
    expiresAt: nowMs + timeoutMs,
  })
}

export function revokeSession(sid) {
  if (!sid) return
  activeSessions.delete(sid)
  revokedSessions.set(sid, Date.now())
}

export function refreshSessionTimeout(sid, ttlSec) {
  if (!sid) return
  const nowMs = Date.now()
  const timeoutMs = Math.max(60, Number(ttlSec) || 1800) * 1000
  revokedSessions.delete(sid)
  activeSessions.set(sid, {
    lastActiveAt: nowMs,
    expiresAt: nowMs + timeoutMs,
  })
}

export function pruneInMemorySessions() {
  const cutoffMs = Date.now() - 24 * 60 * 60 * 1000
  for (const [sid, session] of activeSessions.entries()) {
    if (session.expiresAt < cutoffMs) activeSessions.delete(sid)
  }
  for (const [sid, revokedAt] of revokedSessions.entries()) {
    if (revokedAt < cutoffMs) revokedSessions.delete(sid)
  }
}

function getSecret() {
  const secret = process.env.JWT_SECRET
  if (!secret) {
    throw new Error('JWT_SECRET environment variable is required.')
  }
  return secret
}

export function invalidateSessionTimeoutCache() {
  cachedTimeoutAt = 0
}

export async function getConfiguredSessionTimeoutSec() {
  const now = Date.now()
  if (now - cachedTimeoutAt < 5000) return cachedTimeoutSec
  try {
    const data = await getInternalAppSettingByKey('global')
    if (data?.preferences) {
      cachedTimeoutSec = parseSessionTimeoutSeconds(data.preferences.session)
    }
  } catch {}
  cachedTimeoutAt = now
  return cachedTimeoutSec
}

export function signToken(payload, expiresIn = process.env.JWT_EXPIRES_IN || '7d') {
  return jwt.sign(payload, getSecret(), { expiresIn })
}

export async function verifyActiveSession(decoded) {
  if (!decoded?.sid) return { ok: true }
  if (revokedSessions.has(decoded.sid)) {
    return { ok: false, reason: 'Session ended. Please sign in again.' }
  }

  const nowMs = Date.now()
  const timeoutSec = await getConfiguredSessionTimeoutSec()
  const timeoutMs = timeoutSec * 1000
  let session = activeSessions.get(decoded.sid)

  if (!session) {
    // Hydrate after hot-reload/restart using JWT expiration until explicit logout or idle timeout
    const tokenExpMs = decoded.exp ? decoded.exp * 1000 : nowMs + timeoutMs
    session = { lastActiveAt: nowMs, expiresAt: tokenExpMs }
    activeSessions.set(decoded.sid, session)
  }

  if (nowMs > session.expiresAt || nowMs - session.lastActiveAt > timeoutMs) {
    revokeSession(decoded.sid)
    return { ok: false, reason: 'Session expired due to inactivity. Please sign in again.' }
  }

  if (nowMs - session.lastActiveAt > 30000) {
    session.lastActiveAt = nowMs
    session.expiresAt = nowMs + timeoutMs
  }
  return { ok: true }
}

export function isSuperAdmin(user) {
  if (!user?.role) return true
  return String(user.role).trim().toLowerCase() === 'super admin'
}

export function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.' })
  }
  if (!isSuperAdmin(req.user)) {
    return res.status(403).json({ error: 'Forbidden: Super Admin access required.' })
  }
  next()
}

export function getUserOrgIds(user) {
  const ids = new Set()
  if (user?.orgId) ids.add(String(user.orgId))
  if (Array.isArray(user?.orgIds)) {
    for (const id of user.orgIds) {
      if (id) ids.add(String(id))
    }
  }
  return ids
}

export function actorName(user) {
  return user?.name || user?.email || 'Admin'
}

export function assertOrgAccess(user, targetOrgId = null, targetOrgIds = []) {
  if (isSuperAdmin(user)) return true
  const allowed = getUserOrgIds(user)
  if (allowed.size === 0) {
    const err = new Error('Your account is not assigned to any organization.')
    err.status = 403
    throw err
  }
  if (targetOrgId && allowed.has(String(targetOrgId))) return true
  if (Array.isArray(targetOrgIds) && targetOrgIds.some(id => id && allowed.has(String(id)))) return true

  const err = new Error('Forbidden: you do not have permission to access another organization.')
  err.status = 403
  throw err
}

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null
  if (!token) {
    return res.status(401).json({ error: 'Authentication required.' })
  }
  try {
    const decoded = jwt.verify(token, getSecret())
    const sessionCheck = await verifyActiveSession(decoded)
    if (!sessionCheck.ok) {
      return res.status(401).json({ error: sessionCheck.reason || 'Invalid or expired session token.' })
    }
    req.user = decoded
    next()
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session token.' })
  }
}
