import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import jwt from 'jsonwebtoken'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import authRoutes from './routes/auth.js'
import organizationsRoutes from './routes/organizations.js'
import { productsRouter, categoriesRouter } from './routes/products.js'
import { inventoryRouter, materialsRouter } from './routes/inventory.js'
import customersRoutes from './routes/customers.js'
import transactionsRoutes from './routes/transactions.js'
import staffRoutes from './routes/staff.js'
import suppliersRoutes from './routes/suppliers.js'
import notificationsRoutes from './routes/notifications.js'
import { activityLogsRouter, settingsRouter, securityQuestionsRouter } from './routes/settings.js'
import reportsRoutes from './routes/reports.js'
import uploadsRoutes from './routes/uploads.js'
import syncRoutes from './routes/sync.js'
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js'
import { getUserOrgIds, isSuperAdmin, pruneInMemorySessions, verifyActiveSession } from './middleware/auth.js'
import { pruneRecoveryAttempts } from './lib/recoveryRateLimit.js'
import { getSupabase } from './lib/supabase.js'
import { runStartupCheck } from './lib/startupCheck.js'
import { addSseClient, closeAllSseClients, setOrgRealtimeHandler, startSupabaseRealtime, stopSupabaseRealtime } from './lib/realtime.js'
import { startCodeAndDbAutoSync } from './lib/autoSync.js'
import { closeOrgPools, ensureOrgRealtimePublications, scheduleOrgPull, startBackgroundOrgSyncJob, stopBackgroundOrgSyncJob, syncAllOrganizations } from './lib/orgSync.js'
import { closeInternalPool } from './lib/internalDb.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const distDir = path.resolve(__dirname, '../dist')
const distIndex = path.join(distDir, 'index.html')

const BOOT_ID = randomUUID()

const app = express()
const HOST = process.env.HOST || '0.0.0.0'
const PORT = parseInt(process.env.PORT || '4000', 10)
const isProduction = process.env.NODE_ENV === 'production'
const allowedOrigins = new Set(
  [
    ...String(process.env.CLIENT_ORIGIN || 'http://localhost:5173')
      .split(',')
      .map(s => s.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    process.env.RENDER_EXTERNAL_URL,
    process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '',
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
  ]
    .filter(Boolean)
    .map(s => String(s).replace(/\/+$/, ''))
)

function isPrivateOrLocalHostname(hostname) {
  const host = String(hostname || '').toLowerCase()
  if (!host) return false
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host === '0.0.0.0' ||
    host.endsWith('.localhost')
  ) {
    return true
  }
  if (isProduction) return false
  return (
    host.endsWith('.local') ||
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)
  )
}

function isAllowedOrigin(origin, req) {
  if (!origin) return true
  if (allowedOrigins.has('*')) return true

  const normalized = String(origin).trim().replace(/\/+$/, '')
  if (allowedOrigins.has(normalized)) return true

  let parsed
  try {
    parsed = new URL(normalized)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    return true
  }

  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
  const requestHost = String(req.headers.host || '').trim().toLowerCase()
  const originHost = parsed.host.toLowerCase()

  return Boolean(
    originHost &&
    (originHost === requestHost || (forwardedHost && originHost === forwardedHost))
  )
}

app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}))
app.use(cors((req, cb) => {
  const origin = req.headers.origin
  if (isAllowedOrigin(origin, req)) {
    return cb(null, { origin: true, credentials: true })
  }
  const err = new Error('Not allowed by CORS')
  err.status = 403
  console.warn('[cors] Blocked origin:', origin, 'host:', req.headers['x-forwarded-host'] || req.headers.host)
  return cb(err)
}))
app.use(morgan('dev'))
app.use(express.json({ limit: '15mb' }))
app.use(express.urlencoded({ extended: true, limit: '15mb' }))

const healthHandler = (_req, res) => {
  res.status(200).json({
    ok: true,
    service: 'minilikha-server',
    bootId: BOOT_ID,
    supabaseConfigured: Boolean(getSupabase()),
    timestamp: new Date().toISOString(),
  })
}

app.get('/health', healthHandler)
app.get('/api/health', healthHandler)

// Authenticated Server-Sent Events stream backed by Supabase Realtime
app.get('/api/events', async (req, res) => {
  const token = String(req.query.token || '').trim() || (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!token || !process.env.JWT_SECRET) {
    return res.status(401).json({ error: 'Authentication required.' })
  }
  let user = null
  try {
    user = jwt.verify(token, process.env.JWT_SECRET)
    const sessionCheck = await verifyActiveSession(user)
    if (!sessionCheck.ok) {
      return res.status(401).json({ error: sessionCheck.reason || 'Invalid or expired session token.' })
    }
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session token.' })
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  res.write(`data: ${JSON.stringify({ type: 'connected', bootId: BOOT_ID, ts: Date.now() })}\n\n`)

  const filterOrgId = req.query.orgId ? String(req.query.orgId).trim() : null
  const remove = addSseClient(res, user, filterOrgId)
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n') } catch {}
  }, 25000)

  req.on('close', () => {
    clearInterval(heartbeat)
    remove()
  })
})

app.use('/api/auth', authRoutes)
app.use('/api/organizations', organizationsRoutes)
app.use('/api/products', productsRouter)
app.use('/api/categories', categoriesRouter)
app.use('/api/inventory', inventoryRouter)
app.use('/api/materials', materialsRouter)
app.use('/api/customers', customersRoutes)
app.use('/api/transactions', transactionsRoutes)
app.use('/api/staff', staffRoutes)
app.use('/api/suppliers', suppliersRoutes)
app.use('/api/notifications', notificationsRoutes)
app.use('/api/settings', settingsRouter)
app.use('/api/security-questions', securityQuestionsRouter)
app.use('/api/activity-logs', activityLogsRouter)
app.use('/api/reports', reportsRoutes)
app.use('/api/uploads', uploadsRoutes)
app.use('/api/sync', syncRoutes)

app.use('/api', notFoundHandler)

if (fs.existsSync(distIndex)) {
  app.use(express.static(distDir))
  app.get('*', (_req, res) => {
    res.sendFile(distIndex)
  })
} else {
  app.get('/', (_req, res) => {
    res.status(200).json({ ok: true, service: 'minilikha-server', health: '/api/health' })
  })
  app.use(notFoundHandler)
}

app.use(errorHandler)

process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason instanceof Error ? reason.stack || reason.message : reason)
})

process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err?.stack || err)
})

function pruneExpiredAuthState() {
  pruneInMemorySessions()
  pruneRecoveryAttempts()
}

const maintenanceTimers = []

function startMaintenanceScheduler() {
  maintenanceTimers.push(setTimeout(pruneExpiredAuthState, 30 * 1000))
  maintenanceTimers.push(setInterval(pruneExpiredAuthState, 6 * 60 * 60 * 1000))
}

function bindServerWithRetry(port, host, maxRetries = 6, delayMs = 250) {
  return new Promise((resolve, reject) => {
    let attempts = 0
    const tryListen = () => {
      const s = app.listen(port, host)
      const onError = (err) => {
        s.off('listening', onListening)
        if (err.code === 'EADDRINUSE' && attempts < maxRetries) {
          attempts += 1
          try { s.close() } catch {}
          setTimeout(tryListen, delayMs)
          return
        }
        reject(err)
      }
      const onListening = () => {
        s.off('error', onError)
        console.log(`MiniLikha API server listening on http://${host}:${port}`)
        resolve(s)
      }
      s.once('error', onError)
      s.once('listening', onListening)
    }
    tryListen()
  })
}

async function boot() {
  let server
  try {
    server = await bindServerWithRetry(PORT, HOST)
  } catch (err) {
    if (err.code === 'EADDRINUSE') {
      console.error(`[server] Port ${PORT} is already in use on ${HOST}. Run "npm run dev" from root to clean up stale server processes, or stop the process using port ${PORT}.`)
    } else {
      console.error(`[server] Failed to bind http://${HOST}:${PORT}: ${err.message}`)
    }
    process.exit(1)
  }

  server.requestTimeout = 120000
  server.keepAliveTimeout = 65000
  server.headersTimeout = 66000

  let stopAutoSync = null
  let shuttingDown = false
  const shutdown = async () => {
    if (shuttingDown) return
    shuttingDown = true
    for (const t of maintenanceTimers) {
      clearTimeout(t)
      clearInterval(t)
    }
    maintenanceTimers.length = 0
    try { stopAutoSync?.() } catch {}
    stopBackgroundOrgSyncJob()
    closeAllSseClients()

    const forceTimer = setTimeout(() => process.exit(0), 2000)
    forceTimer.unref()

    await Promise.allSettled([
      new Promise((resolve) => {
        try {
          server.close(() => resolve())
          server.closeAllConnections?.()
        } catch {
          resolve()
        }
      }),
      stopSupabaseRealtime(),
      closeOrgPools(),
      closeInternalPool(),
    ])
    clearTimeout(forceTimer)
    process.exit(0)
  }

  process.once('SIGINT', () => shutdown('SIGINT'))
  process.once('SIGTERM', () => shutdown('SIGTERM'))

  try {
    await runStartupCheck()
    await ensureOrgRealtimePublications().catch(err => console.warn('[realtime pub]', err.message))
    setOrgRealtimeHandler((dbKey) => scheduleOrgPull(dbKey, 'realtime'))
    startSupabaseRealtime()
    startBackgroundOrgSyncJob()
    startMaintenanceScheduler()
    if (process.env.NODE_ENV !== 'production') {
      stopAutoSync = startCodeAndDbAutoSync()
    }
    syncAllOrganizations({ triggerType: 'startup' })
      .catch(err => console.warn('[initial org sync]', err.message))
  } catch (err) {
    console.error('[startup check error]', err.message)
  }
}

boot()
