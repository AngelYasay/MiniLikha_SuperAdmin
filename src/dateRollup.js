export const DATE_PERIOD_MODES = [
  ['day', 'Daily'],
  ['month', 'Monthly'],
  ['quarter', 'Quarterly'],
  ['year', 'Yearly'],
]

export const BUSINESS_TIME_ZONE = 'Asia/Manila'
export const DATE_PERIOD_STORAGE_KEY = 'ml-date-rollup-period'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MS_PER_DAY = 24 * 60 * 60 * 1000

const manilaFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
})

const getPartsFromInstant = (date) => {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null
  const parts = Object.fromEntries(
    manilaFormatter.formatToParts(date)
      .filter(part => part.type !== 'literal')
      .map(part => [part.type, Number(part.value)]),
  )
  return {
    year: parts.year,
    month: parts.month - 1,
    day: parts.day,
    hour: parts.hour,
  }
}

const validCalendarDate = (year, month, day) => {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function getManilaDateParts(value) {
  if (!value) return null
  if (value instanceof Date) return getPartsFromInstant(value)

  const raw = String(value).trim()
  if (!raw) return null

  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (dateOnly) {
    const year = Number(dateOnly[1])
    const month = Number(dateOnly[2])
    const day = Number(dateOnly[3])
    return validCalendarDate(year, month, day) ? { year, month: month - 1, day, hour: null } : null
  }

  const localDateTime = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/)
  const hasOffset = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(raw)
  if (localDateTime && !hasOffset) {
    const [, yearText, monthText, dayText, hourText, minuteText, secondText = '0'] = localDateTime
    const year = Number(yearText)
    const month = Number(monthText)
    const day = Number(dayText)
    const hour = Number(hourText)
    const minute = Number(minuteText)
    const second = Number(secondText)
    if (!validCalendarDate(year, month, day) || hour > 23 || minute > 59 || second > 59) return null
    return getPartsFromInstant(new Date(Date.UTC(year, month - 1, day, hour - 8, minute, second)))
  }

  return getPartsFromInstant(new Date(raw))
}

export function normalizeDatePeriod(period) {
  if (!period || !DATE_PERIOD_MODES.some(([mode]) => mode === period.mode)) return null
  const year = Number(period.year)
  const monthInput = Number(period.month ?? 0)
  const dayInput = Number(period.day ?? 1)
  if (!Number.isInteger(year) || year < 1 || year > 9999) return null
  if (!Number.isInteger(monthInput) || monthInput < 0 || monthInput > 11) return null

  const mode = period.mode
  const month = mode === 'year' ? 0 : mode === 'quarter' ? Math.floor(monthInput / 3) * 3 : monthInput
  if (mode === 'year' || mode === 'quarter' || mode === 'month') {
    return { mode, year, month, day: 1 }
  }

  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const day = Math.min(daysInMonth, Math.max(1, Number.isInteger(dayInput) ? dayInput : 1))
  return { mode, year, month, day }
}

export function getCurrentManilaDateParts() {
  return getPartsFromInstant(new Date())
}

export function getCurrentDatePeriod() {
  const today = getCurrentManilaDateParts()
  return { mode: 'month', year: today.year, month: today.month, day: 1 }
}

export function getDefaultDatePeriod(transactions = []) {
  let latest = null
  for (const transaction of transactions) {
    const parts = getManilaDateParts(transaction.date)
    if (!parts) continue
    if (!latest || dateOrdinal(parts) > dateOrdinal(latest)) latest = parts
  }
  return latest
    ? { mode: 'month', year: latest.year, month: latest.month, day: 1 }
    : getCurrentDatePeriod()
}

export function readStoredDatePeriod() {
  try {
    const stored = JSON.parse(localStorage.getItem(DATE_PERIOD_STORAGE_KEY) || 'null')
    return normalizeDatePeriod(stored)
  } catch {
    return null
  }
}

export function storeDatePeriod(period) {
  try {
    const normalized = normalizeDatePeriod(period)
    if (normalized) localStorage.setItem(DATE_PERIOD_STORAGE_KEY, JSON.stringify(normalized))
  } catch {}
}

function dateOrdinal(parts) {
  return Date.UTC(parts.year, parts.month, parts.day) / MS_PER_DAY
}

export function isDateInPeriod(value, period) {
  const date = getManilaDateParts(value)
  const normalized = normalizeDatePeriod(period)
  if (!date || !normalized || date.year !== normalized.year) return false

  if (normalized.mode === 'year') return true
  if (normalized.mode === 'quarter') {
    return Math.floor(date.month / 3) === Math.floor(normalized.month / 3)
  }
  if (date.month !== normalized.month) return false
  return normalized.mode === 'month' || date.day === normalized.day
}

export function getPreviousDatePeriod(period) {
  const normalized = normalizeDatePeriod(period)
  if (!normalized) return null

  if (normalized.mode === 'year') return { ...normalized, year: normalized.year - 1 }
  if (normalized.mode === 'day') {
    const previous = new Date(Date.UTC(normalized.year, normalized.month, normalized.day - 1))
    return { mode: 'day', year: previous.getUTCFullYear(), month: previous.getUTCMonth(), day: previous.getUTCDate() }
  }

  const monthsBack = normalized.mode === 'quarter' ? 3 : 1
  const previous = new Date(Date.UTC(normalized.year, normalized.month - monthsBack, 1))
  return normalizeDatePeriod({
    mode: normalized.mode,
    year: previous.getUTCFullYear(),
    month: previous.getUTCMonth(),
    day: 1,
  })
}

export function rollUpDatePeriod(period) {
  const normalized = normalizeDatePeriod(period)
  if (!normalized) return null
  if (normalized.mode === 'day') return normalizeDatePeriod({ ...normalized, mode: 'month' })
  if (normalized.mode === 'month') return normalizeDatePeriod({ ...normalized, mode: 'quarter' })
  if (normalized.mode === 'quarter') return normalizeDatePeriod({ ...normalized, mode: 'year' })
  return normalized
}

export function formatDatePeriod(period) {
  const normalized = normalizeDatePeriod(period)
  if (!normalized) return ''
  if (normalized.mode === 'year') return String(normalized.year)
  if (normalized.mode === 'quarter') return `Q${Math.floor(normalized.month / 3) + 1} ${normalized.year}`
  if (normalized.mode === 'month') return `${MONTHS[normalized.month]} ${normalized.year}`
  return `${SHORT_MONTHS[normalized.month]} ${normalized.day}, ${normalized.year}`
}

export function getDatePeriodBreadcrumbs(period) {
  const normalized = normalizeDatePeriod(period)
  if (!normalized) return []

  const quarterMonth = Math.floor(normalized.month / 3) * 3
  const crumbs = [{
    label: String(normalized.year),
    period: { mode: 'year', year: normalized.year, month: 0, day: 1 },
  }]

  if (normalized.mode !== 'year') {
    crumbs.push({
      label: `Q${Math.floor(normalized.month / 3) + 1}`,
      period: { mode: 'quarter', year: normalized.year, month: quarterMonth, day: 1 },
    })
  }
  if (normalized.mode === 'month' || normalized.mode === 'day') {
    crumbs.push({
      label: MONTHS[normalized.month],
      period: { mode: 'month', year: normalized.year, month: normalized.month, day: 1 },
    })
  }
  if (normalized.mode === 'day') {
    crumbs.push({ label: String(normalized.day), period: normalized })
  }
  return crumbs
}

function hourLabel(hour) {
  if (hour === 0) return '12 AM'
  if (hour < 12) return `${hour} AM`
  if (hour === 12) return '12 PM'
  return `${hour - 12} PM`
}

function periodBuckets(period, includeUnknownHour) {
  const normalized = normalizeDatePeriod(period)
  if (!normalized) return []

  if (normalized.mode === 'day') {
    const hours = Array.from({ length: 24 }, (_, hour) => ({
      key: `hour-${hour}`,
      label: hourLabel(hour),
      hour,
      drillPeriod: null,
      transactions: [],
    }))
    if (includeUnknownHour) {
      hours.push({ key: 'time-unavailable', label: 'Time unavailable', hour: null, drillPeriod: null, transactions: [] })
    }
    return hours
  }

  if (normalized.mode === 'month') {
    const count = new Date(Date.UTC(normalized.year, normalized.month + 1, 0)).getUTCDate()
    return Array.from({ length: count }, (_, index) => {
      const day = index + 1
      return {
        key: `day-${day}`,
        label: String(day),
        day,
        drillPeriod: { mode: 'day', year: normalized.year, month: normalized.month, day },
        transactions: [],
      }
    })
  }

  const startMonth = normalized.mode === 'quarter' ? normalized.month : 0
  const count = normalized.mode === 'quarter' ? 3 : 12
  return Array.from({ length: count }, (_, index) => {
    const month = startMonth + index
    return {
      key: `month-${month}`,
      label: SHORT_MONTHS[month],
      month,
      drillPeriod: { mode: 'month', year: normalized.year, month, day: 1 },
      transactions: [],
    }
  })
}

export function groupTransactionsByPeriod(transactions = [], period) {
  const normalized = normalizeDatePeriod(period)
  if (!normalized) return []
  const inRange = transactions.filter(transaction => isDateInPeriod(transaction.date, normalized))
  const hasUnknownHour = normalized.mode === 'day'
    && inRange.some(transaction => getManilaDateParts(transaction.createdAt)?.hour == null)
  const buckets = periodBuckets(normalized, hasUnknownHour)

  for (const transaction of inRange) {
    const parts = getManilaDateParts(transaction.date)
    if (!parts) continue
    let index
    if (normalized.mode === 'year') index = parts.month
    else if (normalized.mode === 'quarter') index = parts.month - normalized.month
    else if (normalized.mode === 'month') index = parts.day - 1
    else {
      const hour = getManilaDateParts(transaction.createdAt)?.hour
      index = hour == null ? 24 : hour
    }
    if (buckets[index]) buckets[index].transactions.push(transaction)
  }
  return buckets
}

export function getPercentChange(current, previous) {
  const before = Number(previous)
  if (!Number.isFinite(before) || before === 0) return null
  const now = Number(current)
  if (!Number.isFinite(now)) return null
  return Math.round(((now - before) / Math.abs(before)) * 1000) / 10
}

export function getComparisonLabel(period) {
  const normalized = normalizeDatePeriod(period)
  const label = DATE_PERIOD_MODES.find(([mode]) => mode === normalized?.mode)?.[1]?.toLowerCase() || 'period'
  return `vs previous ${label.replace(/ly$/, '')}`
}
