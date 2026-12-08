import nodemailer from 'nodemailer'
import { getInternalAppSettingByKey, listInternalAdminUsers } from './internalDb.js'

const sentNotificationIds = new Set()

const TZ_MAP = {
  'GMT+8 Manila': 'Asia/Manila',
  'GMT+9 Tokyo': 'Asia/Tokyo',
  'GMT+0 UTC': 'UTC',
  'GMT-8 Los Angeles': 'America/Los_Angeles',
}

export function resolveServerTimeZone(label = 'GMT+8 Manila') {
  return TZ_MAP[label] || 'Asia/Manila'
}

export function formatServerDate(value = new Date(), dateFormat = 'DD/MM/YYYY', tzLabel = 'GMT+8 Manila') {
  const d = value instanceof Date ? value : new Date(value)
  if (isNaN(d.getTime())) return String(value || '')
  const timeZone = resolveServerTimeZone(tzLabel)
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(d)
      .filter(p => p.type !== 'literal')
      .map(p => [p.type, p.value])
  )
  if (dateFormat === 'MM/DD/YYYY') return `${parts.month}/${parts.day}/${parts.year}`
  if (dateFormat === 'YYYY-MM-DD') return `${parts.year}-${parts.month}-${parts.day}`
  return `${parts.day}/${parts.month}/${parts.year}`
}

async function getGlobalSettingsSnapshot() {
  const data = await getInternalAppSettingByKey('global').catch(() => null)
  return {
    company: data?.business?.company || 'MiniLikha Handmade Crafts Inc.',
    bizEmail: data?.business?.bizEmail || 'hello@minilikha.com',
    dateFormat: data?.preferences?.dateFormat || 'DD/MM/YYYY',
    timezone: data?.preferences?.timezone || 'GMT+8 Manila',
    emailNotif: Boolean(data?.preferences?.emailNotif),
  }
}

async function getAdminRecipients(fallbackEmail) {
  const envTo = String(process.env.EMAIL_TO || '').trim()
  if (envTo) return envTo
  const data = await listInternalAdminUsers().catch(() => [])
  const list = (data || []).map(r => r.email).filter(Boolean)
  return list.length ? list.join(', ') : fallbackEmail
}

function createSmtpTransport() {
  if (process.env.SMTP_URL) {
    return nodemailer.createTransport(process.env.SMTP_URL)
  }
  if (process.env.SMTP_HOST) {
    return nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT || '587', 10),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
    })
  }
  return null
}

/** Deliver an email notification when Settings emailNotif is enabled and SMTP/Edge delivery is configured. */
export async function sendNotificationEmailIfEnabled(notificationRow) {
  if (!notificationRow?.id) return { skipped: true, reason: 'missing_notification' }
  const idStr = String(notificationRow.id)
  if (sentNotificationIds.has(idStr)) return { skipped: true, reason: 'duplicate' }

  const settings = await getGlobalSettingsSnapshot()
  if (!settings || !settings.emailNotif) return { skipped: true, reason: 'disabled' }

  const edgeUrl = String(process.env.EMAIL_EDGE_FUNCTION_URL || '').trim()
  const transport = edgeUrl ? null : createSmtpTransport()
  if (!edgeUrl && !transport) return { skipped: true, reason: 'no_smtp' }

  sentNotificationIds.add(idStr)
  if (sentNotificationIds.size > 1000) {
    const first = sentNotificationIds.values().next().value
    sentNotificationIds.delete(first)
  }

  const senderEmail = settings.bizEmail || 'hello@minilikha.com'
  const fromAddress = `${settings.company} <${senderEmail}>`
  const to = await getAdminRecipients(senderEmail)
  const dateStr = formatServerDate(notificationRow.created_at || new Date(), settings.dateFormat, settings.timezone)
  const subject = `[MiniLikha] ${notificationRow.type === 'warning' ? 'Alert' : 'Notification'}: ${notificationRow.text}`
  const text = `${notificationRow.text}\nDate: ${dateStr}\nSection: ${notificationRow.nav || 'dashboard'}\n`

  if (edgeUrl) {
    const resp = await fetch(edgeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.SUPABASE_SERVICE_ROLE_KEY ? { Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` } : {}),
      },
      body: JSON.stringify({ from: fromAddress, to, subject, text, kind: 'notification' }),
    })
    if (!resp.ok) throw new Error(`Edge function returned HTTP ${resp.status}`)
    return { ok: true, sent: true, status: 'sent_edge', sender: senderEmail, recipient: to }
  }

  const info = await transport.sendMail({ from: fromAddress, to, subject, text })
  return { ok: true, sent: true, status: 'sent', sender: senderEmail, recipient: to, providerMessageId: info?.messageId || null }
}
