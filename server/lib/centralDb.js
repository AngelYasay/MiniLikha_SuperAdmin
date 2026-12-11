import pg from 'pg'
import { loadEnvFiles } from './supabase.js'

let centralPool = null
let syncCentralPool = null

function getConnectionString() {
  loadEnvFiles(false)
  const connectionString = String(process.env.SUPABASE_DB_URL || '').trim()
  if (!connectionString) {
    const err = new Error('SUPABASE_DB_URL is required for central database access.')
    err.status = 503
    throw err
  }
  return connectionString
}

function createPool(max, queryTimeoutMs = 30000) {
  const pool = new pg.Pool({
    connectionString: getConnectionString(),
    ssl: { rejectUnauthorized: false },
    max,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 30000,
    query_timeout: queryTimeoutMs,
  })
  pool.on('error', err => console.warn('[central database pool]', err.message))
  return pool
}

export function getCentralPool() {
  if (!centralPool) centralPool = createPool(5, 30000)
  return centralPool
}

export function getSyncCentralPool(_dbKey = 'default') {
  if (!syncCentralPool) syncCentralPool = createPool(3, 60000)
  return syncCentralPool
}

export async function queryCentral(sql, params = []) {
  const pool = getCentralPool()
  let lastError = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const { rows } = await pool.query(sql, params)
      return rows
    } catch (error) {
      lastError = error
      const msg = String(error?.message || '')
      const retryable =
        ['ECHECKOUTTIMEOUT', '08006', 'ETIMEDOUT', 'ECONNRESET', '57P01'].includes(error?.code) ||
        msg.includes('ECHECKOUTTIMEOUT') ||
        msg.includes('Connection terminated')
      if (!retryable || attempt === 2) throw error
      await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)))
    }
  }
  throw lastError
}

export async function closeCentralPool() {
  const pools = [centralPool, syncCentralPool]
  centralPool = null
  syncCentralPool = null
  await Promise.all(pools.filter(Boolean).map(pool => pool.end().catch(() => {})))
}
