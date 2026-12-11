import {
  deleteAllInternalNotifications,
  deleteInternalNotificationById,
  getInternalNotificationById,
  insertInternalNotification,
  listInternalNotifications,
  markAllInternalNotificationsRead,
  markInternalNotificationRead,
} from '../lib/internalDb.js'
import { broadcastChange } from '../lib/realtime.js'
import { sendNotificationEmailIfEnabled } from '../lib/mailer.js'
import { mapNotification } from '../utils/mappers.js'
import { assertValidUuid, formatTimeLabel, writeAuditLog } from '../utils/helpers.js'

export async function listNotifications(req, res, next) {
  try {
    const requested = Number(req.query?.limit || 100)
    const limit = Math.min(200, Math.max(1, Number.isFinite(requested) ? Math.floor(requested) : 100))
    const data = await listInternalNotifications(limit)
    res.json({ notifications: data.map(mapNotification) })
  } catch (err) {
    next(err)
  }
}

export async function createNotificationHandler(req, res, next) {
  try {
    const { text, type = 'info', nav = 'dashboard', refType, refId, refTab, ref_type, ref_id, ref_tab } = req.validated
    const resolvedRefType = refType ?? ref_type ?? nav ?? null
    const resolvedRefId = refId ?? ref_id
    const resolvedRefTab = refTab ?? ref_tab ?? null
    const data = await insertInternalNotification({
      text,
      type,
      nav,
      unread: true,
      time_label: formatTimeLabel(),
      ref_type: resolvedRefType,
      ref_id: resolvedRefId != null ? String(resolvedRefId) : null,
      ref_tab: resolvedRefTab,
    })
    await writeAuditLog({ actor: req.user?.email, tableName: 'notifications', recordId: data.id, action: 'INSERT', newValues: data })
    broadcastChange('notifications', 'INSERT')
    sendNotificationEmailIfEnabled(data).catch(err => console.warn('[notification mailer]', err.message))
    res.status(201).json({ notification: mapNotification(data) })
  } catch (err) {
    next(err)
  }
}

export async function markNotificationRead(req, res, next) {
  try {
    const { id } = req.params
    assertValidUuid(id, 'notification')
    const existing = await getInternalNotificationById(id)
    if (!existing) return res.status(404).json({ error: 'Notification not found.' })
    const data = await markInternalNotificationRead(id)
    await writeAuditLog({ actor: req.user?.email, tableName: 'notifications', recordId: id, action: 'UPDATE', oldValues: existing, newValues: data })
    broadcastChange('notifications', 'UPDATE')
    res.json({ notification: mapNotification(data) })
  } catch (err) {
    next(err)
  }
}

export async function markAllNotificationsRead(req, res, next) {
  try {
    await markAllInternalNotificationsRead()
    await writeAuditLog({ actor: req.user?.email, tableName: 'notifications', recordId: 'all', action: 'UPDATE', newValues: { unread: false } })
    broadcastChange('notifications', 'UPDATE')
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}

export async function deleteNotification(req, res, next) {
  try {
    const { id } = req.params
    assertValidUuid(id, 'notification')
    const existing = await getInternalNotificationById(id)
    if (!existing) return res.status(404).json({ error: 'Notification not found.' })
    await deleteInternalNotificationById(id)
    await writeAuditLog({ actor: req.user?.email, tableName: 'notifications', recordId: id, action: 'DELETE', oldValues: existing })
    broadcastChange('notifications', 'DELETE', { recordId: id })
    res.json({ ok: true, id })
  } catch (err) {
    next(err)
  }
}

export async function deleteAllNotifications(req, res, next) {
  try {
    await deleteAllInternalNotifications()
    await writeAuditLog({ actor: req.user?.email, tableName: 'notifications', recordId: 'all', action: 'DELETE', newValues: { deletedAll: true } })
    broadcastChange('notifications', 'DELETE', { recordId: 'all' })
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}
