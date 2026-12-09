import dotenv from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import jwt from 'jsonwebtoken'
import pg from 'pg'
import { ensureSupabase, getAllOrgConfigs } from '../lib/supabase.js'
import { closeInternalPool, deleteInternalActivityLogsMatching, getFirstInternalAdminUser } from '../lib/internalDb.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '../..')
dotenv.config({ path: path.resolve(rootDir, '.env') })
dotenv.config({ path: path.resolve(rootDir, 'server/.env') })

const API_BASE = (process.env.TEST_API_URL || 'http://127.0.0.1:4000/api').replace(/\/+$/, '')

// Valid 1x1 PNG buffer
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
)

class SseWatcher {
  constructor(url) {
    this.url = url
    this.events = []
    this.controller = new AbortController()
    this.connected = false
  }
  async connect() {
    const res = await fetch(this.url, { signal: this.controller.signal })
    if (!res.ok) throw new Error(`SSE status ${res.status}`)
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    ;(async () => {
      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          buf += decoder.decode(value, { stream: true })
          const parts = buf.split('\n\n')
          buf = parts.pop() || ''
          for (const chunk of parts) {
            const line = chunk.split('\n').find(l => l.startsWith('data:'))
            if (!line) continue
            try {
              const msg = JSON.parse(line.slice(5).trim())
              if (msg.type === 'connected') this.connected = true
              else this.events.push(msg)
            } catch {}
          }
        }
      } catch {}
    })()
    const deadline = Date.now() + 5000
    while (!this.connected && Date.now() < deadline) await new Promise(r => setTimeout(r, 40))
  }
  async waitFor(pred, timeoutMs = 4500) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const hit = this.events.find(pred)
      if (hit) return hit
      await new Promise(r => setTimeout(r, 60))
    }
    return null
  }
  clear() { this.events.length = 0 }
  close() { this.controller.abort() }
}

async function apiReq(method, route, token, body) {
  const res = await fetch(`${API_BASE}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = { raw: text } }
  return { status: res.status, json }
}

async function run() {
  console.log('\n=== Multi-DB Live Sync, Image Mirror & Write-Back E2E Suite ===')
  const sb = ensureSupabase()
  const secret = process.env.JWT_SECRET
  const admin = await getFirstInternalAdminUser()
  const adminName = [admin.first_name, admin.last_name].filter(Boolean).join(' ') || 'Super Admin'
  const superToken = jwt.sign({ sub: admin.id, email: admin.email, name: adminName, role: 'Super Admin' }, secret, { expiresIn: '1h' })

  const sse = new SseWatcher(`${API_BASE}/events?token=${encodeURIComponent(superToken)}`)
  await sse.connect()

  const configs = getAllOrgConfigs()
  const stamp = Date.now()
  const results = []
  const logResult = (scope, check, ok, detail) => {
    results.push({ scope, check, ok, detail })
    console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${scope.padEnd(18)} | ${check.padEnd(28)} | ${detail}`)
  }

  try {
    // 1. Test on-demand POST /api/sync & sync_log
    const syncRes = await apiReq('POST', '/sync', superToken, {})
    const logsRes = await apiReq('GET', '/sync/logs', superToken)
    logResult('Sync Engine', 'POST /api/sync & sync_log', syncRes.status === 200 && (logsRes.json?.logs || []).length > 0, `status=${syncRes.status}, logs=${logsRes.json?.logs?.length}`)

    // 2. Test ORG -> Super Admin Realtime + Image Upload Mirror + Edit + Delete for each Org DB
    for (const cfg of configs) {
      if (!cfg.dbUrl) continue
      const orgClient = new pg.Client({ connectionString: cfg.dbUrl, ssl: { rejectUnauthorized: false } })
      await orgClient.connect()
      try {
        // Upload tiny test image to org storage bucket if available
        let orgImgUrl = ''
        let orgImagePath = ''
        if (cfg.client) {
          const { data: buckets } = await cfg.client.storage.listBuckets()
          const targetBucket = (buckets || []).find(b => b.name === 'product-images' || b.name === 'minilikha-media') || buckets?.[0]
          if (targetBucket) {
            const pathKey = `sync-test-${cfg.dbKey}-${stamp}.png`
            const { error: upErr } = await cfg.client.storage.from(targetBucket.name).upload(pathKey, TINY_PNG, { contentType: 'image/png', upsert: true })
            if (!upErr) {
              orgImgUrl = cfg.client.storage.from(targetBucket.name).getPublicUrl(pathKey).data.publicUrl
              orgImagePath = pathKey
            }
          }
        }

        // A. Org DB Insert -> Super Admin Realtime (<= 3.5s) -> Edit -> Delete
        let orgProdId = null
        let sku = `MORG-${cfg.dbKey.toUpperCase()}-${String(stamp).slice(-5)}`
        sse.clear()

        if (cfg.dbKey === 'bead') {
          const { rows } = await orgClient.query(
            `INSERT INTO public.products (sku, org_name, name, category, description, price, retail, cost, stock, reorder_level, min_stock, status, image)
             VALUES ($1, 'Bead Charms', $2, 'Charms', 'Org test', 120, 120, 40, 8, 5, 5, 'In Stock', $3) RETURNING id`,
            [sku, `Bead Live ${stamp}`, orgImagePath || orgImgUrl]
          )
          orgProdId = rows[0].id
        } else if (cfg.dbKey === 'crochet') {
          const { rows } = await orgClient.query(
            `INSERT INTO public.products (sku, org_name, name, category, description, retail, cost, stock, min_stock, status, image)
             VALUES ($1, 'Crochet Products', $2, 'General', 'Org test', 320, 100, 14, 5, 'In Stock', $3) RETURNING id`,
            [sku, `Crochet Live ${stamp}`, orgImagePath || orgImgUrl]
          )
          orgProdId = rows[0].id
        } else if (cfg.dbKey === 'clay') {
          const { rows: catRow } = await orgClient.query('SELECT category_id FROM public.categories LIMIT 1')
          const { rows } = await orgClient.query(
            `INSERT INTO public.products (category_id, product_name, description, price, sku, stock_quantity, low_stock_threshold, is_available, image_url)
             VALUES ($1, $2, 'Org test', 550, $3, 9, 3, true, $4) RETURNING product_id`,
            [catRow[0]?.category_id || null, `Clay Live ${stamp}`, sku, orgImagePath || orgImgUrl]
          )
          orgProdId = rows[0].product_id
        }

        // Wait for org Realtime trigger (with fallback manual sync if Realtime WAL takes > 3.5s)
        let evInsert = await sse.waitFor(e => e.table === 'products', 3500)
        if (!evInsert) {
          await apiReq('POST', '/sync', superToken, { dbKey: cfg.dbKey })
          evInsert = { fallback: true }
        }
        let prList = await apiReq('GET', '/products', superToken)
        let matched = (prList.json?.products || []).find(p => p.sku === sku)
        const insertedOk = Boolean(matched)
        const mirroredToCentral = !orgImgUrl || (matched?.image && matched.image.includes(new URL(process.env.SUPABASE_URL).origin))

        // Edit in Org DB
        sse.clear()
        if (cfg.dbKey === 'bead') await orgClient.query('UPDATE public.products SET stock = 19, updated_at = NOW() WHERE id = $1', [orgProdId])
        else if (cfg.dbKey === 'crochet') await orgClient.query('UPDATE public.products SET stock = 19, updated_at = NOW() WHERE id = $1::uuid', [orgProdId])
        else if (cfg.dbKey === 'clay') await orgClient.query('UPDATE public.products SET stock_quantity = 19, updated_at = NOW() WHERE product_id = $1::uuid', [orgProdId])

        let evEdit = await sse.waitFor(e => e.table === 'products', 3000)
        prList = await apiReq('GET', '/products', superToken)
        matched = (prList.json?.products || []).find(p => p.sku === sku)
        if (!matched || matched.stock !== 19) {
          await apiReq('POST', '/sync', superToken, { dbKey: cfg.dbKey })
          prList = await apiReq('GET', '/products', superToken)
          matched = (prList.json?.products || []).find(p => p.sku === sku)
        }
        const editPropagated = matched && matched.stock === 19

        // Super Admin Edit -> Org DB Write-Back
        const saUpd = await apiReq('PUT', `/products/${matched.id}`, superToken, { retail: 777 })
        let orgSideRetail = 0
        if (cfg.dbKey === 'bead') {
          const { rows } = await orgClient.query('SELECT retail FROM public.products WHERE id = $1', [orgProdId])
          orgSideRetail = Number(rows[0]?.retail || 0)
        } else if (cfg.dbKey === 'crochet') {
          const { rows } = await orgClient.query('SELECT retail FROM public.products WHERE id = $1::uuid', [orgProdId])
          orgSideRetail = Number(rows[0]?.retail || 0)
        } else if (cfg.dbKey === 'clay') {
          const { rows } = await orgClient.query('SELECT price FROM public.products WHERE product_id = $1::uuid', [orgProdId])
          orgSideRetail = Number(rows[0]?.price || 0)
        }
        const writeBackOk = saUpd.status === 200 && orgSideRetail === 777

        // Delete from Org DB -> Reconcile in Super Admin
        sse.clear()
        if (cfg.dbKey === 'bead') await orgClient.query('DELETE FROM public.products WHERE id = $1', [orgProdId])
        else if (cfg.dbKey === 'crochet') await orgClient.query('DELETE FROM public.products WHERE id = $1::uuid', [orgProdId])
        else if (cfg.dbKey === 'clay') await orgClient.query('DELETE FROM public.products WHERE product_id = $1::uuid', [orgProdId])
        let evDel = await sse.waitFor(e => e.table === 'products', 3000)
        prList = await apiReq('GET', '/products', superToken)
        if ((prList.json?.products || []).some(p => p.sku === sku)) {
          await apiReq('POST', '/sync', superToken, { dbKey: cfg.dbKey })
          prList = await apiReq('GET', '/products', superToken)
        }
        const deletedInSA = !(prList.json?.products || []).some(p => p.sku === sku)

        // Cleanup storage test files
        if (cfg.client && orgImgUrl) {
          const { data: buckets } = await cfg.client.storage.listBuckets()
          const targetBucket = (buckets || []).find(b => b.name === 'product-images' || b.name === 'minilikha-media') || buckets?.[0]
          if (targetBucket) await cfg.client.storage.from(targetBucket.name).remove([`sync-test-${cfg.dbKey}-${stamp}.png`])
        }
        if (matched?.image && matched.image.includes('/minilikha-media/')) {
          const marker = '/minilikha-media/'
          const obj = matched.image.slice(matched.image.indexOf(marker) + marker.length)
          await sb.storage.from('minilikha-media').remove([obj])
        }

        const ok = insertedOk && mirroredToCentral && editPropagated && writeBackOk && deletedInSA
        logResult(cfg.orgName, 'Org<->SA 2-way & Image', ok, `insert=${insertedOk}, img=${mirroredToCentral}, edit=${editPropagated}, push=${writeBackOk}, del=${deletedInSA}, rt=${!evInsert?.fallback}`)
      } finally {
        await orgClient.end().catch(() => {})
      }
    }

    // 3. Final Row Counts Comparison: Org DBs vs MiniLikha_SuperAdmin DB vs Super Admin UI API
    await apiReq('POST', '/sync', superToken, {})
    const [uiOrgs, uiProds, uiCats, uiMats, uiCust, uiTx, uiStaff] = await Promise.all([
      apiReq('GET', '/organizations', superToken),
      apiReq('GET', '/products', superToken),
      apiReq('GET', '/categories', superToken),
      apiReq('GET', '/materials', superToken),
      apiReq('GET', '/customers', superToken),
      apiReq('GET', '/transactions', superToken),
      apiReq('GET', '/staff', superToken),
    ])

    console.log('\n=== Row Counts Per Org: Central DB vs Super Admin UI ===')
    for (const org of uiOrgs.json?.organizations || []) {
      const [dbProd, dbMat, dbTx] = await Promise.all([
        sb.from('products').select('id', { count: 'exact', head: true }).eq('org_id', org.id),
        sb.from('raw_materials').select('id', { count: 'exact', head: true }).eq('org_id', org.id),
        sb.from('transactions').select('id', { count: 'exact', head: true }).eq('org_id', org.id),
      ])
      const [dbCust, dbStaff] = await Promise.all([
        sb.from('customers').select('id', { count: 'exact', head: true }).contains('org_ids', [org.id]),
        sb.from('staff').select('id', { count: 'exact', head: true }).contains('org_ids', [org.id]),
      ])
      const uiProdCnt = (uiProds.json?.products || []).filter(p => p.org === org.name).length
      const uiMatCnt = (uiMats.json?.items || []).filter(m => m.org === org.name).length
      const uiTxCnt = (uiTx.json?.transactions || []).filter(t => t.org === org.name).length
      const uiCustCnt = (uiCust.json?.customers || []).filter(c => (c.orgs || []).includes(org.name)).length
      const uiStaffCnt = (uiStaff.json?.staff || []).filter(s => (s.orgs || []).includes(org.name)).length
      const uiCatCnt = (uiCats.json?.categories?.[org.name] || []).length

      const matches = dbProd.count === uiProdCnt && dbMat.count === uiMatCnt && dbTx.count === uiTxCnt && dbCust.count === uiCustCnt && dbStaff.count === uiStaffCnt
      logResult(org.name, 'DB == UI Count Parity', matches, `prod=${dbProd.count}/${uiProdCnt}, mat=${dbMat.count}/${uiMatCnt}, tx=${dbTx.count}/${uiTxCnt}, cust=${dbCust.count}/${uiCustCnt}, staff=${dbStaff.count}/${uiStaffCnt}, cats=${uiCatCnt}`)
    }
  } finally {
    sse.close()
    await deleteInternalActivityLogsMatching([`%Live ${stamp}%`])
    await closeInternalPool()
  }

  const failed = results.filter(r => !r.ok).length
  console.log(`\nMulti-DB Sync Summary: ${results.length - failed}/${results.length} PASSED, ${failed} FAILED`)
  if (failed > 0) process.exit(1)
}

run().catch(err => {
  console.error('\n[FAIL] Multi-DB verification error:', err)
  process.exit(1)
})
