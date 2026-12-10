import { getReportDateKey, getReportDateParts, getReportPeriodOptions } from './reporting.js'

export function getDashboardPeriodKey(value, mode, timeZone) {
  const date = getReportDateParts(value, timeZone)
  if (!date) return null
  if (mode === 'year') return String(date.year)
  if (mode === 'quarter') return `${date.year}-Q${Math.floor(date.month / 3) + 1}`
  if (mode === 'month') return `${date.year}-${String(date.month + 1).padStart(2, '0')}`
  return getReportDateKey(date)
}

export function getDashboardPeriodOptions(transactions, mode, timeZone) {
  return getReportPeriodOptions(transactions, mode, timeZone)
}

export function isWithinDashboardPeriodRange(value, mode, from, to, timeZone) {
  if (mode === 'all') return true
  if (!from && !to) return false
  const key = getDashboardPeriodKey(value, mode, timeZone)
  return Boolean(key && (!from || key >= from) && (!to || key <= to))
}

export function getDashboardPeriodBounds(mode, value) {
  if (mode === 'year') {
    const year = Number(value)
    return { start: { year, month: 0, day: 1 }, end: { year, month: 11, day: 31 } }
  }

  const parts = String(value).split('-')
  const year = Number(parts[0])
  if (mode === 'quarter') {
    const startMonth = (Number(parts[1].slice(1)) - 1) * 3
    return {
      start: { year, month: startMonth, day: 1 },
      end: { year, month: startMonth + 2, day: new Date(Date.UTC(year, startMonth + 3, 0)).getUTCDate() },
    }
  }
  if (mode === 'month') {
    const month = Number(parts[1]) - 1
    return { start: { year, month, day: 1 }, end: { year, month, day: new Date(Date.UTC(year, month + 1, 0)).getUTCDate() } }
  }
  const month = Number(parts[1]) - 1
  const day = Number(parts[2])
  return { start: { year, month, day }, end: { year, month, day } }
}
