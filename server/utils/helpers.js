import { ensureSupabase } from '../lib/supabase.js'
import { insertInternalActivityLog, insertInternalNotification } from '../lib/internalDb.js'
import { broadcastChange } from '../lib/realtime.js'
import { sendNotificationEmailIfEnabled } from '../lib/mailer.js'

export function parseSessionTimeoutSeconds(label) {
  const s = String(label || '').trim().toLowerCase()
  if (!s) return 1800
  if (/^\d+$/.test(s)) return Math.max(60, Number(s))
  if (s.includes('15')) return 15 * 60
  if (s.includes('30')) return 30 * 60
  if (s.includes('4') && s.includes('hour')) return 4 * 3600
  if (s.includes('1') && s.includes('hour')) return 3600
  return 1800
}

export function normalizeAnswer(answer = '') {
  return String(answer).trim().toLowerCase().replace(/\s+/g, ' ')
}

export function formatTimeLabel(date = new Date()) {
  return `Today, ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
}

export function formatShortDate(date = new Date()) {
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

export function computeProductStatus(stock, minStock = 10) {
  const s = Number(stock) || 0
  const m = Number(minStock) || 10
  if (s <= 0) return 'Out of Stock'
  if (s <= m) return 'Low Stock'
  return 'In Stock'
}

export function computeInventoryStatus(stock, reorder = 10) {
  const s = Number(stock) || 0
  const r = Number(reorder) || 10
  if (s <= 0) return 'Out of Stock'
  if (s <= r * 0.3) return 'Critical Low'
  if (s <= r) return 'Low Stock'
  if (s <= r * 1.5) return 'Reorder Soon'
  return 'Sufficient'
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value) {
  return UUID_RE.test(String(value || '').trim())
}

export function assertValidUuid(value, label = 'record') {
  if (!isUuid(value)) {
    const err = new Error(`Invalid ${label} ID.`)
    err.status = 400
    throw err
  }
}

export async function resolveOrg(dbOrUnused, orgNameOrId) {
  if (!orgNameOrId) return null
  const sb = ensureSupabase()
  const query = sb.from('organizations').select('*')
  const { data, error } = isUuid(orgNameOrId)
    ? await query.eq('id', String(orgNameOrId).trim()).maybeSingle()
    : await query.ilike('name', String(orgNameOrId).trim()).maybeSingle()
  if (error) throw error
  return data
}

export async function resolveOrgList(orgRefs = []) {
  const list = Array.isArray(orgRefs) ? orgRefs.filter(Boolean) : []
  if (list.length === 0) return { orgId: null, orgIds: [], orgs: [] }
  const sb = ensureSupabase()
  const { data: allOrgs, error } = await sb.from('organizations').select('id, name').order('created_at', { ascending: true })
  if (error) throw error
  const matched = []
  const seen = new Set()
  for (const ref of list) {
    const s = String(ref).trim()
    const found = (allOrgs || []).find(o => o.id === s || o.name.toLowerCase() === s.toLowerCase())
    if (found && !seen.has(found.id)) {
      seen.add(found.id)
      matched.push(found)
    }
  }
  return {
    orgId: matched[0]?.id || null,
    orgIds: matched.map(m => m.id),
    orgs: matched.map(m => m.name),
  }
}

export async function createNotification(_dbUnused, text, type = 'info', nav = 'dashboard', { refType = null, refId = null, refTab = null } = {}) {
  try {
    const data = await insertInternalNotification({
      text,
      type,
      nav,
      unread: true,
      time_label: formatTimeLabel(),
      ref_type: refType || nav || null,
      ref_id: refId != null ? String(refId) : null,
      ref_tab: refTab || null,
    })
    if (data?.id) {
      broadcastChange('notifications', 'INSERT', { recordId: data.id })
      sendNotificationEmailIfEnabled(data).catch(err => console.warn('[notification mailer]', err.message))
    }
    return data
  } catch (err) {
    console.warn('[notification]', err.message)
    return null
  }
}

export async function logActivity(_dbUnused, actor, action, detail, color = '#6b7280') {
  try {
    const data = await insertInternalActivityLog({
      actor: actor || 'Admin',
      action,
      detail,
      color,
      time_label: formatTimeLabel(),
    })
    if (data?.id) broadcastChange('activity_logs', 'INSERT', { recordId: data.id })
    return data
  } catch (err) {
    console.warn('[activity]', err.message)
    return null
  }
}

export async function writeAuditLog() {
  return null
}
