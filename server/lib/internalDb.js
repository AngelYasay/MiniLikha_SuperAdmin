import pg from 'pg'
import { loadEnvFiles } from './supabase.js'

let internalPool = null

function getInternalPool() {
  if (!internalPool) {
    loadEnvFiles(false)
    const dbUrl = String(process.env.SUPABASE_DB_URL || '').trim()
    if (!dbUrl) {
      const err = new Error('SUPABASE_DB_URL is required to access minilikha_internal tables.')
      err.status = 503
      throw err
    }
    internalPool = new pg.Pool({
      connectionString: dbUrl,
      ssl: { rejectUnauthorized: false },
      max: 6,
    })
    internalPool.on('error', (err) => {
      console.warn('[internalDb pool]', err.message)
    })
  }
  return internalPool
}

export async function queryCentral(text, params = []) {
  return getInternalPool().query(text, params)
}

export async function closeInternalPool() {
  if (!internalPool) return
  const pool = internalPool
  internalPool = null
  await pool.end().catch(() => {})
}

export async function listInternalNotifications() {
  const pool = getInternalPool()
  const { rows } = await pool.query(
    'SELECT * FROM minilikha_internal.notifications ORDER BY created_at DESC'
  )
  return rows
}

export async function getInternalNotificationById(id) {
  if (!id) return null
  const pool = getInternalPool()
  const { rows } = await pool.query(
    'SELECT * FROM minilikha_internal.notifications WHERE id = $1 LIMIT 1',
    [id]
  )
  return rows[0] || null
}

export async function insertInternalNotification(payload) {
  const pool = getInternalPool()
  const {
    text,
    type = 'info',
    nav = 'dashboard',
    unread = true,
    time_label = 'Today',
    ref_type = null,
    ref_id = null,
    ref_tab = null,
  } = payload
  const { rows } = await pool.query(
    `INSERT INTO minilikha_internal.notifications
      (text, type, nav, unread, time_label, ref_type, ref_id, ref_tab)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [text, type, nav, Boolean(unread), time_label, ref_type, ref_id, ref_tab]
  )
  return rows[0]
}

export async function markInternalNotificationRead(id) {
  const pool = getInternalPool()
  const { rows } = await pool.query(
    'UPDATE minilikha_internal.notifications SET unread = FALSE WHERE id = $1 RETURNING *',
    [id]
  )
  return rows[0] || null
}

export async function markAllInternalNotificationsRead() {
  const pool = getInternalPool()
  await pool.query('UPDATE minilikha_internal.notifications SET unread = FALSE WHERE unread = TRUE')
}

export async function deleteInternalNotificationById(id) {
  const pool = getInternalPool()
  await pool.query('DELETE FROM minilikha_internal.notifications WHERE id = $1', [id])
}

export async function deleteAllInternalNotifications() {
  const pool = getInternalPool()
  await pool.query('DELETE FROM minilikha_internal.notifications')
}

export async function deleteInternalNotificationsMatching(patterns = []) {
  const list = Array.isArray(patterns) ? patterns.filter(Boolean) : []
  if (list.length === 0) return
  const pool = getInternalPool()
  await pool.query(
    'DELETE FROM minilikha_internal.notifications WHERE text ILIKE ANY($1::text[])',
    [list]
  )
}

export async function listInternalAppSettings() {
  const pool = getInternalPool()
  const { rows } = await pool.query(
    'SELECT * FROM minilikha_internal.app_settings ORDER BY created_at ASC'
  )
  return rows
}

export async function getInternalAppSettingByKey(settingKey) {
  if (!settingKey) return null
  const pool = getInternalPool()
  const { rows } = await pool.query(
    'SELECT * FROM minilikha_internal.app_settings WHERE setting_key = $1 LIMIT 1',
    [settingKey]
  )
  return rows[0] || null
}

export async function upsertInternalAppSetting({
  setting_key,
  theme_id = 'blush',
  surface = 'solid',
  business = {},
  preferences = {},
}) {
  const pool = getInternalPool()
  const { rows } = await pool.query(
    `INSERT INTO minilikha_internal.app_settings (setting_key, theme_id, surface, business, preferences)
     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)
     ON CONFLICT (setting_key) DO UPDATE SET
       theme_id = EXCLUDED.theme_id,
       surface = EXCLUDED.surface,
       business = EXCLUDED.business,
       preferences = EXCLUDED.preferences
     RETURNING *`,
    [setting_key, theme_id, surface, JSON.stringify(business || {}), JSON.stringify(preferences || {})]
  )
  return rows[0]
}

export async function updateInternalAppSettingKeyById(id, nextKey) {
  const pool = getInternalPool()
  const { rows } = await pool.query(
    'UPDATE minilikha_internal.app_settings SET setting_key = $1 WHERE id = $2 RETURNING *',
    [nextKey, id]
  )
  return rows[0] || null
}

export async function updateInternalAppSettingThemeById(id, themeId) {
  const pool = getInternalPool()
  const { rows } = await pool.query(
    'UPDATE minilikha_internal.app_settings SET theme_id = $1 WHERE id = $2 RETURNING *',
    [themeId, id]
  )
  return rows[0] || null
}

export async function deleteInternalAppSettingById(id) {
  const pool = getInternalPool()
  await pool.query('DELETE FROM minilikha_internal.app_settings WHERE id = $1', [id])
}

export async function listInternalActivityLogs(limit = null) {
  const pool = getInternalPool()
  if (limit && Number.isFinite(Number(limit))) {
    const { rows } = await pool.query(
      'SELECT * FROM minilikha_internal.activity_logs ORDER BY created_at DESC LIMIT $1',
      [Number(limit)]
    )
    return rows
  }
  const { rows } = await pool.query(
    'SELECT * FROM minilikha_internal.activity_logs ORDER BY created_at DESC'
  )
  return rows
}

export async function getInternalActivityLogById(id) {
  if (!id) return null
  const pool = getInternalPool()
  const { rows } = await pool.query(
    'SELECT * FROM minilikha_internal.activity_logs WHERE id = $1 LIMIT 1',
    [id]
  )
  return rows[0] || null
}

export async function insertInternalActivityLog({
  actor = 'Admin',
  action = '',
  detail = '',
  color = '#6b7280',
  time_label = 'Today',
}) {
  const pool = getInternalPool()
  const { rows } = await pool.query(
    `INSERT INTO minilikha_internal.activity_logs (actor, action, detail, color, time_label)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [actor || 'Admin', action, detail, color, time_label]
  )
  return rows[0]
}

export async function deleteInternalActivityLogById(id) {
  const pool = getInternalPool()
  await pool.query('DELETE FROM minilikha_internal.activity_logs WHERE id = $1', [id])
}

export async function deleteAllInternalActivityLogs() {
  const pool = getInternalPool()
  await pool.query('DELETE FROM minilikha_internal.activity_logs')
}

export async function deleteInternalActivityLogsMatching(patterns = []) {
  const list = Array.isArray(patterns) ? patterns.filter(Boolean) : []
  if (list.length === 0) return
  const pool = getInternalPool()
  await pool.query(
    'DELETE FROM minilikha_internal.activity_logs WHERE detail ILIKE ANY($1::text[])',
    [list]
  )
}

const ADMIN_UPDATE_COLUMNS = new Set([
  'first_name',
  'last_name',
  'email',
  'phone',
  'password_hash',
  'avatar_url',
  'role',
  'security_questions',
])

export async function listInternalAdminUsers() {
  const pool = getInternalPool()
  const { rows } = await pool.query(
    'SELECT * FROM minilikha_internal.admin_users ORDER BY created_at ASC'
  )
  return rows
}

export async function getFirstInternalAdminUser() {
  const pool = getInternalPool()
  const { rows } = await pool.query(
    'SELECT * FROM minilikha_internal.admin_users ORDER BY created_at ASC LIMIT 1'
  )
  return rows[0] || null
}

export async function getInternalAdminUserById(id) {
  if (!id) return null
  const pool = getInternalPool()
  const { rows } = await pool.query(
    'SELECT * FROM minilikha_internal.admin_users WHERE id = $1 LIMIT 1',
    [id]
  )
  return rows[0] || null
}

export async function getInternalAdminUserByEmail(email) {
  if (!email) return null
  const pool = getInternalPool()
  const { rows } = await pool.query(
    'SELECT * FROM minilikha_internal.admin_users WHERE lower(email) = lower($1) LIMIT 1',
    [String(email).trim()]
  )
  return rows[0] || null
}

export async function insertInternalAdminUser({
  first_name = '',
  last_name = '',
  email,
  phone = '',
  password_hash,
  avatar_url = '',
  role = 'Super Admin',
  security_questions = [],
}) {
  const pool = getInternalPool()
  const { rows } = await pool.query(
    `INSERT INTO minilikha_internal.admin_users
      (first_name, last_name, email, phone, password_hash, avatar_url, role, security_questions)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
     RETURNING *`,
    [
      first_name,
      last_name,
      String(email).trim().toLowerCase(),
      phone,
      password_hash,
      avatar_url,
      role,
      JSON.stringify(Array.isArray(security_questions) ? security_questions : []),
    ]
  )
  return rows[0]
}

export async function updateInternalAdminUserById(id, updates) {
  const cols = []
  const values = []
  let idx = 1
  for (const [key, val] of Object.entries(updates || {})) {
    if (!ADMIN_UPDATE_COLUMNS.has(key) || val === undefined) continue
    if (key === 'security_questions') {
      cols.push(`${key} = $${idx++}::jsonb`)
      values.push(JSON.stringify(Array.isArray(val) ? val : []))
    } else {
      cols.push(`${key} = $${idx++}`)
      values.push(val)
    }
  }
  if (cols.length === 0) return getInternalAdminUserById(id)
  const pool = getInternalPool()
  const { rows } = await pool.query(
    `UPDATE minilikha_internal.admin_users SET ${cols.join(', ')} WHERE id = $${idx} RETURNING *`,
    [...values, id]
  )
  return rows[0] || null
}

export async function deleteInternalAdminUserById(id) {
  const pool = getInternalPool()
  await pool.query('DELETE FROM minilikha_internal.admin_users WHERE id = $1', [id])
}
