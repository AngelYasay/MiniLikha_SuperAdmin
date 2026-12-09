import { createClient } from '@supabase/supabase-js'
import dotenv from 'dotenv'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const serverEnvPath = path.resolve(__dirname, '../.env')
const rootEnvPath = path.resolve(__dirname, '../../.env')

function applyParsedEnv(filePath, override = false) {
  if (!fs.existsSync(filePath)) return
  const parsed = dotenv.parse(fs.readFileSync(filePath, 'utf8'))
  for (const [key, val] of Object.entries(parsed)) {
    const trimmed = String(val ?? '').trim()
    if (!trimmed) continue
    if (override || !process.env[key]) {
      process.env[key] = trimmed
    }
  }
}

export function loadEnvFiles(override = false) {
  applyParsedEnv(rootEnvPath, override)
  applyParsedEnv(serverEnvPath, override)
}

loadEnvFiles(false)

export let STORAGE_BUCKET = process.env.SUPABASE_STORAGE_BUCKET || 'minilikha-media'

function buildSupabaseClient() {
  const rawUrl = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!rawUrl || !key) {
    console.warn('[supabase] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment.')
    return null
  }
  const url = /^https?:\/\//i.test(rawUrl) ? new URL(rawUrl).origin : rawUrl
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

export let supabase = buildSupabaseClient()

const ORG_ENV_DEFS = [
  { dbKey: 'bead', orgName: 'Bead Charms', urlVar: 'SUPABASE_BEAD_URL', keyVar: 'SUPABASE_BEAD_SERVICE_ROLE_KEY', dbVar: 'SUPABASE_BEAD_DB_URL', assetVar: 'BEAD_ASSET_BASE_URL' },
  { dbKey: 'crochet', orgName: 'Crochet Products', urlVar: 'SUPABASE_CROCHET_URL', keyVar: 'SUPABASE_CROCHET_SERVICE_ROLE_KEY', dbVar: 'SUPABASE_CROCHET_DB_URL', assetVar: 'CROCHET_ASSET_BASE_URL' },
  { dbKey: 'clay', orgName: 'Clay Figurines', urlVar: 'SUPABASE_CLAY_URL', keyVar: 'SUPABASE_CLAY_SERVICE_ROLE_KEY', dbVar: 'SUPABASE_CLAY_DB_URL', assetVar: 'CLAY_ASSET_BASE_URL' },
]

function normalizeOrigin(rawUrl) {
  const s = String(rawUrl || '').trim()
  if (!s) return ''
  try {
    return /^https?:\/\//i.test(s) ? new URL(s).origin : s
  } catch {
    return s
  }
}

function buildOrgSupabaseClients() {
  const map = new Map()
  for (const def of ORG_ENV_DEFS) {
    const url = normalizeOrigin(process.env[def.urlVar])
    const key = String(process.env[def.keyVar] || '').trim()
    if (url && key) {
      map.set(def.dbKey, createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }))
    }
  }
  return map
}

let orgClients = buildOrgSupabaseClients()

export function getAllOrgConfigs() {
  return ORG_ENV_DEFS.map(def => ({
    dbKey: def.dbKey,
    orgName: def.orgName,
    url: normalizeOrigin(process.env[def.urlVar]),
    serviceKey: String(process.env[def.keyVar] || '').trim(),
    dbUrl: String(process.env[def.dbVar] || '').trim(),
    assetBaseUrl: String(process.env[def.assetVar] || '').trim().replace(/\/+$/, ''),
    client: orgClients.get(def.dbKey) || null,
  }))
}

export function reloadSupabaseClient() {
  loadEnvFiles(true)
  STORAGE_BUCKET = process.env.SUPABASE_STORAGE_BUCKET || 'minilikha-media'
  supabase = buildSupabaseClient()
  orgClients = buildOrgSupabaseClients()
  mirrorCache.clear()
  orgStorageBucketCache.clear()
  return supabase
}

export async function fetchAllRows(buildQuery, pageSize = 1000) {
  const all = []
  let from = 0
  while (true) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1)
    if (error) throw error
    const rows = data || []
    all.push(...rows)
    if (rows.length < pageSize) break
    from += pageSize
  }
  return all
}

export function getSupabase() {
  return supabase
}

export function ensureSupabase() {
  if (!supabase) {
    const err = new Error('Supabase client is not configured. Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.')
    err.status = 503
    throw err
  }
  return supabase
}

export function normalizeOrgDbKey(value = '') {
  const s = String(value).trim().toLowerCase()
  if (s === 'bead' || s.includes('bead')) return 'bead'
  if (s === 'crochet' || s.includes('crochet')) return 'crochet'
  if (s === 'clay' || s.includes('clay')) return 'clay'
  return 'bead'
}

function extractStoragePath(url) {
  if (!url || typeof url !== 'string') return null
  const marker = `/storage/v1/object/public/${STORAGE_BUCKET}/`
  const idx = url.indexOf(marker)
  if (idx === -1) return null
  return decodeURIComponent(url.slice(idx + marker.length).split('?')[0])
}

export async function deleteStorageFileByUrl(url) {
  const objectPath = extractStoragePath(url)
  if (!objectPath || !supabase) return false
  try {
    const { error } = await supabase.storage.from(STORAGE_BUCKET).remove([objectPath])
    if (error) {
      console.warn('[storage delete]', error.message)
      return false
    }
    return true
  } catch (err) {
    console.warn('[storage delete]', err.message)
    return false
  }
}

export async function uploadToStorage(buffer, mimeType, folder, filename) {
  const client = ensureSupabase()
  if (!mimeType || !mimeType.startsWith('image/')) {
    const err = new Error('Only image files are allowed.')
    err.status = 400
    throw err
  }
  if (buffer.length > 5 * 1024 * 1024) {
    const err = new Error('Image must be 5 MB or smaller.')
    err.status = 400
    throw err
  }

  const ext = (filename?.split('.').pop() || mimeType.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '').toLowerCase()
  const objectPath = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`

  const { error } = await client.storage.from(STORAGE_BUCKET).upload(objectPath, buffer, {
    contentType: mimeType,
    upsert: false,
  })
  if (error) {
    const err = new Error(`Storage upload failed: ${error.message}`)
    err.status = 500
    throw err
  }

  const { data } = client.storage.from(STORAGE_BUCKET).getPublicUrl(objectPath)
  return data.publicUrl
}

export async function uploadDataUrlIfNeeded(value, folder) {
  if (!value || typeof value !== 'string' || !value.startsWith('data:image/')) return value || ''
  const match = value.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/)
  if (!match) return ''
  const mimeType = match[1]
  const buffer = Buffer.from(match[2], 'base64')
  return uploadToStorage(buffer, mimeType, folder, `upload.${mimeType.split('/')[1] || 'png'}`)
}

const mirrorCache = new Map()
const orgStorageBucketCache = new Map()

async function getOrgStorageBuckets(cfg) {
  if (orgStorageBucketCache.has(cfg.dbKey)) return orgStorageBucketCache.get(cfg.dbKey)
  const { data, error } = await cfg.client.storage.listBuckets()
  if (error) throw error
  const names = (data || []).map(bucket => bucket.name).filter(Boolean)
  orgStorageBucketCache.set(cfg.dbKey, names)
  return names
}

export async function mirrorOrgImageToStorage(rawUrl, folder = 'products', dbKey = '') {
  const val = String(rawUrl || '').trim()
  if (!val) return ''
  const client = getSupabase()
  if (!client) return val

  const orgCfg = getAllOrgConfigs().find(c => c.dbKey === dbKey)
  const centralOrigin = normalizeOrigin(process.env.SUPABASE_URL)
  if (centralOrigin && val.startsWith(`${centralOrigin}/storage/v1/object/public/${STORAGE_BUCKET}/`)) {
    return val
  }
  if (val.startsWith('data:image/')) {
    const match = val.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/)
    if (!match) return ''
    const mimeType = match[1]
    const buffer = Buffer.from(match[2], 'base64')
    if (!buffer.length || buffer.length > 5 * 1024 * 1024) return ''
    const hash = createHash('sha256').update(buffer).digest('hex').slice(0, 16)
    const dataCacheKey = `${folder}::${dbKey || 'sync'}::data::${hash}`
    if (mirrorCache.has(dataCacheKey)) return mirrorCache.get(dataCacheKey)
    const ext = (mimeType.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '').toLowerCase()
    const objectPath = `${folder}/org-${dbKey || 'sync'}-${hash}.${ext}`
    const { error: upErr } = await client.storage.from(STORAGE_BUCKET).upload(objectPath, buffer, {
      contentType: mimeType,
      upsert: true,
    })
    if (upErr) {
      console.warn(`[image sync ${dbKey || 'unknown'}] Central storage upload failed: ${upErr.message}`)
      return ''
    }
    const { data } = client.storage.from(STORAGE_BUCKET).getPublicUrl(objectPath)
    const publicUrl = data?.publicUrl || ''
    if (publicUrl) mirrorCache.set(dataCacheKey, publicUrl)
    return publicUrl
  }

  let targetUrl = val
  let relativeObjectPath = ''
  if (/^\/?storage\/v1\/object\//i.test(val) && orgCfg?.url) {
    targetUrl = `${orgCfg.url}/${val.replace(/^\/+/, '')}`
  }
  if (!/^https?:\/\//i.test(targetUrl)) {
    if (orgCfg?.assetBaseUrl) {
      targetUrl = `${orgCfg.assetBaseUrl}/${targetUrl.replace(/^\//, '')}`
    } else if (orgCfg?.client) {
      relativeObjectPath = targetUrl.replace(/^\/+/, '')
    } else {
      console.warn(`[image sync ${dbKey || 'unknown'}] Cannot resolve relative ${folder} image without an organization storage client or asset base URL.`)
      return val
    }
  }

  const cacheKey = `${folder}::${dbKey || 'sync'}::${targetUrl}`
  if (mirrorCache.has(cacheKey)) return mirrorCache.get(cacheKey)

  try {
    let buffer = null
    let contentType = ''

    const storageMatch = targetUrl.match(/\/storage\/v1\/object\/(?:public|authenticated|sign)\/([^/]+)\/([^?]+)/i)
    const targetOrigin = /^https?:\/\//i.test(targetUrl) ? normalizeOrigin(targetUrl) : ''
    if (orgCfg?.client && storageMatch && targetOrigin === orgCfg.url) {
      const bucket = storageMatch[1]
      const objPath = decodeURIComponent(storageMatch[2])
      const { data: blob, error } = await orgCfg.client.storage.from(bucket).download(objPath)
      if (!error && blob) {
        contentType = blob.type || ''
        buffer = Buffer.from(await blob.arrayBuffer())
      }
    }

    if (!buffer && orgCfg?.client && relativeObjectPath) {
      const bucketNames = await getOrgStorageBuckets(orgCfg)
      const preferredBuckets = ['product-images', 'minilikha-media', 'products', 'images']
      const buckets = [
        ...preferredBuckets.filter(name => bucketNames.includes(name)),
        ...bucketNames.filter(name => !preferredBuckets.includes(name)),
      ]
      const objectPath = relativeObjectPath.replace(/^\/+/, '')
      for (const bucket of buckets) {
        const bucketPrefix = `${bucket}/`
        const path = objectPath.startsWith(bucketPrefix) ? objectPath.slice(bucketPrefix.length) : objectPath
        const { data: blob, error } = await orgCfg.client.storage.from(bucket).download(path)
        if (!error && blob) {
          contentType = blob.type || ''
          buffer = Buffer.from(await blob.arrayBuffer())
          break
        }
      }
    }

    if (!buffer) {
      if (!/^https?:\/\//i.test(targetUrl)) {
        console.warn(`[image sync ${dbKey || 'unknown'}] Could not find ${folder} image in organization storage.`)
        return val
      }
      const resp = await fetch(targetUrl, { signal: AbortSignal.timeout(10000) })
      if (!resp.ok) {
        console.warn(`[image sync ${dbKey || 'unknown'}] Source image request failed with HTTP ${resp.status}.`)
        return val
      }
      contentType = resp.headers.get('content-type') || ''
      if (contentType && !contentType.startsWith('image/')) {
        console.warn(`[image sync ${dbKey || 'unknown'}] Source returned a non-image response for a ${folder} image.`)
        return val
      }
      buffer = Buffer.from(await resp.arrayBuffer())
    }

    if (!buffer || buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
      console.warn(`[image sync ${dbKey || 'unknown'}] Source ${folder} image was empty or larger than 5 MB.`)
      return val
    }
    if (!contentType || !contentType.startsWith('image/')) contentType = 'image/png'

    const hash = createHash('sha256').update(targetUrl).digest('hex').slice(0, 16)
    const extMatch = targetUrl.split('?')[0].match(/\.([a-z0-9]{2,5})$/i)
    const ext = (extMatch?.[1] || contentType.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '').toLowerCase()
    const objectPath = `${folder}/org-${dbKey || 'sync'}-${hash}.${ext}`

    const { error: upErr } = await client.storage.from(STORAGE_BUCKET).upload(objectPath, buffer, {
      contentType,
      upsert: true,
    })
    if (upErr) {
      console.warn(`[image sync ${dbKey || 'unknown'}] Central storage upload failed: ${upErr.message}`)
      return val
    }

    const { data } = client.storage.from(STORAGE_BUCKET).getPublicUrl(objectPath)
    const publicUrl = data?.publicUrl || val
    mirrorCache.set(cacheKey, publicUrl)
    return publicUrl
  } catch (err) {
    console.warn(`[image sync ${dbKey || 'unknown'}] Could not mirror ${folder} image: ${err.message}`)
    return val
  }
}
