import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { reloadSupabaseClient } from './supabase.js'
import { runStartupCheck } from './startupCheck.js'
import { broadcastChange, restartSupabaseRealtime } from './realtime.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '../..')

let started = false
let timer = null
let syncing = false
let queued = false
let envDirty = false

async function runAutoSyncCycle() {
  if (syncing) {
    queued = true
    return
  }
  syncing = true
  try {
    if (envDirty) {
      envDirty = false
      reloadSupabaseClient()
      await restartSupabaseRealtime()
      console.log('[auto-sync] Reloaded .env and reconnected Supabase client + Realtime')
    }
    await runStartupCheck()
    broadcastChange('*', 'CODE_SYNC')
  } catch (err) {
    console.warn('[auto-sync] Sync failed:', err.message)
  } finally {
    syncing = false
    if (queued) {
      queued = false
      runAutoSyncCycle()
    }
  }
}

function scheduleSync(isEnv = false) {
  if (isEnv) envDirty = true
  clearTimeout(timer)
  timer = setTimeout(() => {
    runAutoSyncCycle()
  }, 400)
}

function safeWatch(targetPath, opts, onChange) {
  if (!fs.existsSync(targetPath)) return null
  try {
    return fs.watch(targetPath, opts, (_eventType, filename) => {
      onChange(filename ? String(filename) : '')
    })
  } catch (err) {
    console.warn(`[auto-sync] Could not watch ${targetPath}:`, err.message)
    return null
  }
}

export function startCodeAndDbAutoSync() {
  if (started) return
  started = true

  const watchers = []
  const migDir = path.resolve(rootDir, 'supabase/migrations')
  const seedFile = path.resolve(rootDir, 'supabase/seed.sql')
  const rootEnv = path.resolve(rootDir, '.env')
  const serverEnv = path.resolve(rootDir, 'server/.env')

  watchers.push(safeWatch(migDir, {}, (f) => {
    if (!f || f.endsWith('.sql')) {
      console.log(`[auto-sync] Detected migration change${f ? `: ${f}` : ''} — syncing database...`)
      scheduleSync(false)
    }
  }))

  watchers.push(safeWatch(seedFile, {}, () => {
    console.log('[auto-sync] Detected seed.sql change — syncing database...')
    scheduleSync(false)
  }))

  for (const envPath of [rootEnv, serverEnv]) {
    watchers.push(safeWatch(envPath, {}, () => {
      console.log(`[auto-sync] Detected ${path.basename(envPath)} change — reloading config & syncing database...`)
      scheduleSync(true)
    }))
  }

  return () => {
    clearTimeout(timer)
    for (const w of watchers) {
      try { w?.close() } catch {}
    }
    started = false
  }
}
