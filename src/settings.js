import { useEffect, useState } from 'react'
import { settingsApi } from './api/resources.js'
import { setAuthToken } from './api/client.js'
import { applySurface, applyTheme } from './theme.js'

export const DEFAULT_SETTINGS = {
  themeId: 'blush',
  surface: 'solid',
  company: 'MiniLikha Handmade Crafts Inc.',
  tin: '123-456-789-000',
  bizEmail: 'hello@minilikha.com',
  bizPhone: '+63 2 8123 4567',
  bizAddress: 'Unit 4B, Salcedo Village, Makati City, Metro Manila 1227',
  invoicePrefix: 'ML-INV-',
  taxRate: '12',
  landing: 'Dashboard',
  session: '30 minutes',
  timezone: 'GMT+8 Manila',
  emailNotif: false,
  lowStock: true,
  businessByOrg: {},
}

let currentSettings = { ...DEFAULT_SETTINGS }
const listeners = new Set()

const TZ_MAP = {
  'GMT+8 Manila': 'Asia/Manila',
  'GMT+9 Tokyo': 'Asia/Tokyo',
  'GMT+0 UTC': 'UTC',
  'GMT-8 Los Angeles': 'America/Los_Angeles',
}

function normalizeSettings(raw) {
  return {
    ...DEFAULT_SETTINGS,
    ...(raw || {}),
    businessByOrg: { ...(raw?.businessByOrg || {}) },
  }
}

export function getSettings() {
  return currentSettings
}

export function setSettingsState(next) {
  currentSettings = normalizeSettings(next)
  applyTheme(currentSettings.themeId)
  applySurface(currentSettings.surface)
  for (const fn of listeners) {
    try { fn(currentSettings) } catch {}
  }
  return currentSettings
}

export function subscribeSettings(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useAppSettings() {
  const [settings, setSettings] = useState(currentSettings)
  useEffect(() => subscribeSettings(setSettings), [])
  return settings
}

export async function loadSettings() {
  const res = await settingsApi.get()
  const next = setSettingsState(res?.settings)
  return { ...res, settings: next }
}

export async function saveBusinessSettings({ scope, biz, invoicePrefix, taxRate }) {
  const business = {
    company: biz.company,
    tin: biz.tin,
    bizEmail: biz.email,
    bizPhone: biz.phone,
    bizAddress: biz.address,
    invoicePrefix,
    taxRate,
  }
  const res = await settingsApi.updateApp({ business, scope, taxRate })
  const next = setSettingsState(res?.settings)
  return { ...res, settings: next }
}

export async function saveSystemSettings(prefs = {}) {
  const { themeId, surface, ...preferences } = prefs
  const payload = {}
  if (themeId !== undefined) payload.themeId = themeId
  if (surface !== undefined) payload.surface = surface
  if (Object.keys(preferences).length > 0) payload.preferences = preferences
  const res = await settingsApi.updateApp(payload)
  if (res?.token) setAuthToken(res.token)
  const next = setSettingsState(res?.settings)
  return { ...res, settings: next }
}

export function getBusinessForScope(settings = currentSettings, scope = 'All Organizations', scopedOrg = null) {
  const base = normalizeSettings(settings)
  if (!scope || scope === 'All Organizations') {
    return {
      company: base.company,
      tin: base.tin,
      email: base.bizEmail,
      phone: base.bizPhone,
      address: base.bizAddress,
      invoicePrefix: base.invoicePrefix,
      taxRate: base.taxRate,
    }
  }
  const orgBiz = base.businessByOrg?.[scope] || {}
  return {
    company: orgBiz.company || scopedOrg?.name || base.company,
    tin: orgBiz.tin || base.tin,
    email: orgBiz.bizEmail || scopedOrg?.email || base.bizEmail,
    phone: orgBiz.bizPhone || scopedOrg?.phone || base.bizPhone,
    address: orgBiz.bizAddress || scopedOrg?.address || base.bizAddress,
    invoicePrefix: orgBiz.invoicePrefix || base.invoicePrefix,
    taxRate: String(orgBiz.taxRate ?? scopedOrg?.tax ?? base.taxRate),
  }
}

export function resolveTimeZone(tzLabel = currentSettings.timezone) {
  return TZ_MAP[tzLabel] || 'Asia/Manila'
}

function parseDateValue(value) {
  if (!value) return null
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value
  const str = String(value).trim()
  if (!str || str === '—' || str === 'Just now') return null
  if (str.toLowerCase() === 'today' || str.toLowerCase().startsWith('today,')) {
    const base = new Date()
    const timeMatch = str.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i)
    if (timeMatch) {
      let hh = parseInt(timeMatch[1], 10)
      const mm = parseInt(timeMatch[2], 10)
      const meridiem = timeMatch[3].toUpperCase()
      if (meridiem === 'PM' && hh < 12) hh += 12
      if (meridiem === 'AM' && hh === 12) hh = 0
      base.setHours(hh, mm, 0, 0)
    }
    return base
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return new Date(`${str}T00:00:00Z`)
  }
  const parsed = new Date(str)
  return isNaN(parsed.getTime()) ? null : parsed
}

export function formatDate(value, settings = currentSettings) {
  const s = settings || currentSettings
  const d = parseDateValue(value)
  if (!d) return value || '—'
  const tz = resolveTimeZone(s.timezone)
  const fmt = s.dateFormat || 'DD/MM/YYYY'
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(d)
      .filter(p => p.type !== 'literal')
      .map(p => [p.type, p.value])
  )
  if (fmt === 'MM/DD/YYYY') return `${parts.month}/${parts.day}/${parts.year}`
  if (fmt === 'YYYY-MM-DD') return `${parts.year}-${parts.month}-${parts.day}`
  return `${parts.day}/${parts.month}/${parts.year}`
}

export function formatDateTime(value, settings = currentSettings) {
  const s = settings || currentSettings
  const d = parseDateValue(value)
  if (!d) return value || '—'
  const tz = resolveTimeZone(s.timezone)
  const datePart = formatDate(d, s)
  const timePart = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(d)
  return `${datePart}, ${timePart}`
}

export function parseSessionTimeoutMs(label = currentSettings.session) {
  const s = String(label || '').trim().toLowerCase()
  if (s.includes('15')) return 15 * 60 * 1000
  if (s.includes('30')) return 30 * 60 * 1000
  if (s.includes('4') && s.includes('hour')) return 4 * 60 * 60 * 1000
  if (s.includes('1') && s.includes('hour')) return 60 * 60 * 1000
  return 30 * 60 * 1000
}
