import dotenv from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import jwt from 'jsonwebtoken'
import { ensureSupabase } from '../lib/supabase.js'
import {
  closeInternalPool,
  deleteInternalActivityLogsMatching,
  deleteInternalNotificationsMatching,
  getFirstInternalAdminUser,
} from '../lib/internalDb.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '../..')
dotenv.config({ path: path.resolve(rootDir, '.env') })
dotenv.config({ path: path.resolve(rootDir, 'server/.env') })

const API_BASE = (process.env.TEST_API_URL || 'http://127.0.0.1:4000/api').replace(/\/+$/, '')

class SseWatcher {
  constructor(name, url) {
    this.name = name
    this.url = url
    this.events = []
    this.controller = new AbortController()
    this.connected = false
  }

  async connect() {
    const res = await fetch(this.url, { signal: this.controller.signal })
    if (!res.ok) throw new Error(`${this.name} SSE failed with ${res.status}`)
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''

    const pump = async () => {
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
    }
    this.pumpPromise = pump()

    const deadline = Date.now() + 5000
    while (!this.connected && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 50))
    }
    if (!this.connected) throw new Error(`${this.name} SSE did not connect in time`)
  }

  async waitFor(predicate, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const hit = this.events.find(predicate)
      if (hit) return hit
      await new Promise(r => setTimeout(r, 40))
    }
    return null
  }

  clear() {
    this.events.length = 0
  }

  close() {
    this.controller.abort()
  }
}

async function apiReq(method, route, token, body) {
  const res = await fetch(`${API_BASE}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = { raw: text } }
  return { status: res.status, json }
}

async function run() {
  console.log('\n=== MiniLikha Two-Way Sync & Org-Scoping Verification ===')
  console.log('Target API:', API_BASE)

  const sb = ensureSupabase()
  const secret = process.env.JWT_SECRET
  if (!secret) throw new Error('JWT_SECRET missing')

  const admin = await getFirstInternalAdminUser()
  const adminName = [admin.first_name, admin.last_name].filter(Boolean).join(' ') || 'Super Admin'
  const superToken = jwt.sign({ sub: admin.id, email: admin.email, name: adminName, role: 'Super Admin' }, secret, { expiresIn: '1h' })

  const { data: orgRows } = await sb.from('organizations').select('*').order('created_at')
  const targetOrgs = orgRows.filter(o => ['Bead Charms', 'Crochet Products', 'Clay Figurines'].includes(o.name))
  if (targetOrgs.length !== 3) throw new Error(`Expected 3 orgs, got ${targetOrgs.length}`)

  const superSse = new SseWatcher('SuperAdmin', `${API_BASE}/events?token=${encodeURIComponent(superToken)}`)
  await superSse.connect()

  const orgWatchers = new Map()
  const orgTokens = new Map()
  for (const org of targetOrgs) {
    const orgUser = {
      sub: `test-org-${org.id}`,
      email: `${org.db_key || org.code.toLowerCase()}@minilikha.com`,
      name: `${org.name} Manager`,
      role: 'Manager',
      orgId: org.id,
      orgIds: [org.id],
    }
    const tok = jwt.sign(orgUser, secret, { expiresIn: '1h' })
    orgTokens.set(org.id, { token: tok, name: orgUser.name })
    const sse = new SseWatcher(org.name, `${API_BASE}/events?token=${encodeURIComponent(tok)}`)
    await sse.connect()
    orgWatchers.set(org.id, sse)
  }

  const results = []
  const stamp = Date.now()
  const record = (orgName, table, ok, detail) => {
    results.push({ orgName, table, ok, detail })
    console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${orgName.padEnd(18)} | ${table.padEnd(20)} | ${detail}`)
  }

  try {
    // HTTP Status & Guard checks (404, 400, 403, never 502)
    const missing = await apiReq('PUT', '/products/00000000-0000-0000-0000-000000000000', superToken, { name: 'Missing' })
    record('Guards', '404 missing id', missing.status === 404, `status=${missing.status}`)
    const badId = await apiReq('PUT', '/products/not-a-uuid', superToken, { name: 'Bad' })
    record('Guards', '400 invalid uuid', badId.status === 400, `status=${badId.status}`)

    const beadOrg = targetOrgs.find(o => o.name === 'Bead Charms')
    const clayOrg = targetOrgs.find(o => o.name === 'Clay Figurines')
    const { data: claySampleProd } = await sb.from('products').select('id').eq('org_id', clayOrg.id).limit(1).single()
    const crossOrgAttempt = await apiReq('PUT', `/products/${claySampleProd.id}`, orgTokens.get(beadOrg.id).token, { name: 'Hack' })
    record('Guards', '403 cross-org deny', crossOrgAttempt.status === 403, `status=${crossOrgAttempt.status}`)

    for (const org of targetOrgs) {
      const { token: orgToken, name: orgActor } = orgTokens.get(org.id)
      const orgSse = orgWatchers.get(org.id)

      // 1. organizations
      try {
        const origDesc = org.description || ''
        orgSse.clear()
        const r1 = await apiReq('PUT', `/organizations/${org.id}`, superToken, { desc: `${origDesc} [SA-${stamp}]`.trim() })
        const ev1 = await orgSse.waitFor(e => e.table === 'organizations' && e.eventType === 'UPDATE' && e.recordId === org.id && e.updatedBy === adminName)
        superSse.clear()
        const r2 = await apiReq('PUT', `/organizations/${org.id}`, orgToken, { desc: origDesc })
        const ev2 = await superSse.waitFor(e => e.table === 'organizations' && e.eventType === 'UPDATE' && e.recordId === org.id && e.updatedBy === orgActor)
        const ok = r1.status === 200 && r2.status === 200 && Boolean(ev1) && Boolean(ev2)
        record(org.name, 'organizations', ok, `${r1.status}/${r2.status}, SA->Org=${Boolean(ev1)}, Org->SA=${Boolean(ev2)}`)
      } catch (err) {
        record(org.name, 'organizations', false, err.message)
      }

      // 2. product_categories (INSERT create + org visibility)
      try {
        const catName = `SyncCat-${org.db_key}-${stamp}`
        orgSse.clear()
        const c1 = await apiReq('POST', '/categories', superToken, { orgId: org.id, name: catName })
        const ev1 = await orgSse.waitFor(e => e.table === 'product_categories' && e.orgId === org.id)
        const c2 = await apiReq('GET', '/categories', orgToken)
        const visibleToOrg = (c2.json?.categories?.[org.name] || []).includes(catName)
        await apiReq('DELETE', `/categories/${c1.json?.category?.id}`, superToken)
        record(org.name, 'product_categories', c1.status === 201 && Boolean(ev1) && visibleToOrg, `status=${c1.status}, sse=${Boolean(ev1)}`)
      } catch (err) {
        record(org.name, 'product_categories', false, err.message)
      }

      // 3. products (two-way UPDATE via API + direct Supabase WAL check + audit_log)
      let prodId = null
      try {
        const cr = await apiReq('POST', '/products', superToken, {
          orgId: org.id,
          sku: `SYNC-PRD-${org.db_key}-${stamp}`,
          name: `Sync Product ${org.name}`,
          category: 'General',
          retail: 199,
          stock: 10,
        })
        prodId = cr.json?.product?.id
        orgSse.clear()
        const r1 = await apiReq('PUT', `/products/${prodId}`, superToken, { name: `Sync Product SA ${stamp}`, orgId: org.id })
        const ev1 = await orgSse.waitFor(e => e.table === 'products' && e.eventType === 'UPDATE' && e.recordId === prodId && e.updatedBy === adminName)
        superSse.clear()
        const r2 = await apiReq('PUT', `/products/${prodId}`, orgToken, { name: `Sync Product Org ${stamp}` })
        const ev2 = await superSse.waitFor(e => e.table === 'products' && e.eventType === 'UPDATE' && e.recordId === prodId && e.updatedBy === orgActor)
        superSse.clear()
        const directActor = `${org.name} DirectDB`
        await sb.from('products').update({ retail: 249, updated_by: directActor }).eq('id', prodId)
        const evDirect = await superSse.waitFor(e => e.table === 'products' && e.eventType === 'UPDATE' && e.recordId === prodId && e.updatedBy === directActor)
        const ok = r1.status === 200 && r2.status === 200 && Boolean(ev1) && Boolean(ev2) && Boolean(evDirect)
        record(org.name, 'products', ok, `${r1.status}/${r2.status}, SA->Org=${Boolean(ev1)}, Org->SA=${Boolean(ev2)}, DirectDB->SA=${Boolean(evDirect)}`)
      } finally {
        if (prodId) await apiReq('DELETE', `/products/${prodId}`, superToken)
      }

      // 4. inventory_items (two-way UPDATE)
      let invId = null
      try {
        const cr = await apiReq('POST', '/inventory', superToken, { orgId: org.id, name: `Sync Inv ${org.name}`, stock: 25, reorder: 5 })
        invId = cr.json?.item?.id
        orgSse.clear()
        const r1 = await apiReq('PUT', `/inventory/${invId}`, superToken, { stock: 30, orgId: org.id })
        const ev1 = await orgSse.waitFor(e => e.table === 'inventory_items' && e.eventType === 'UPDATE' && e.recordId === invId)
        superSse.clear()
        const r2 = await apiReq('PUT', `/inventory/${invId}`, orgToken, { stock: 35 })
        const ev2 = await superSse.waitFor(e => e.table === 'inventory_items' && e.eventType === 'UPDATE' && e.recordId === invId)
        const ok = r1.status === 200 && r2.status === 200 && Boolean(ev1) && Boolean(ev2) && r2.json?.item?.stock === 35
        record(org.name, 'inventory_items', ok, `${r1.status}/${r2.status}, SA->Org=${Boolean(ev1)}, Org->SA=${Boolean(ev2)}`)
      } finally {
        if (invId) await apiReq('DELETE', `/inventory/${invId}`, superToken)
      }

      // 5. raw_materials (two-way UPDATE)
      let matId = null
      try {
        const cr = await apiReq('POST', '/materials', superToken, { orgId: org.id, name: `Sync Mat ${org.name}`, stock: 12, reorder: 3 })
        matId = cr.json?.item?.id
        orgSse.clear()
        const r1 = await apiReq('PUT', `/materials/${matId}`, superToken, { stock: 15, orgId: org.id })
        const ev1 = await orgSse.waitFor(e => e.table === 'raw_materials' && e.eventType === 'UPDATE' && e.recordId === matId)
        superSse.clear()
        const r2 = await apiReq('PUT', `/materials/${matId}`, orgToken, { stock: 18 })
        const ev2 = await superSse.waitFor(e => e.table === 'raw_materials' && e.eventType === 'UPDATE' && e.recordId === matId)
        const ok = r1.status === 200 && r2.status === 200 && Boolean(ev1) && Boolean(ev2) && r2.json?.item?.stock === 18
        record(org.name, 'raw_materials', ok, `${r1.status}/${r2.status}, SA->Org=${Boolean(ev1)}, Org->SA=${Boolean(ev2)}`)
      } finally {
        if (matId) await apiReq('DELETE', `/materials/${matId}`, superToken)
      }

      // 6. customers (two-way UPDATE)
      let custId = null
      try {
        const cr = await apiReq('POST', '/customers', superToken, { name: `Sync Cust ${org.name}`, email: `sync-${org.db_key}-${stamp}@test.local`, orgIds: [org.id] })
        custId = cr.json?.customer?.id
        orgSse.clear()
        const r1 = await apiReq('PUT', `/customers/${custId}`, superToken, { phone: '09111111111' })
        const ev1 = await orgSse.waitFor(e => e.table === 'customers' && e.eventType === 'UPDATE' && e.recordId === custId)
        superSse.clear()
        const r2 = await apiReq('PUT', `/customers/${custId}`, orgToken, { phone: '09222222222' })
        const ev2 = await superSse.waitFor(e => e.table === 'customers' && e.eventType === 'UPDATE' && e.recordId === custId)
        const ok = r1.status === 200 && r2.status === 200 && Boolean(ev1) && Boolean(ev2) && r2.json?.customer?.phone === '09222222222'
        record(org.name, 'customers', ok, `${r1.status}/${r2.status}, SA->Org=${Boolean(ev1)}, Org->SA=${Boolean(ev2)}`)
      } finally {
        if (custId) await apiReq('DELETE', `/customers/${custId}`, superToken)
      }

      // 7. staff (two-way UPDATE)
      let staffId = null
      try {
        const cr = await apiReq('POST', '/staff', superToken, { staffId: `STF-SYNC-${org.db_key}-${stamp}`, name: `Sync Staff ${org.name}`, email: `stf-${org.db_key}-${stamp}@test.local`, role: 'Cashier', orgIds: [org.id] })
        staffId = cr.json?.staff?.id
        orgSse.clear()
        const r1 = await apiReq('PUT', `/staff/${staffId}`, superToken, { role: 'Inventory Clerk' })
        const ev1 = await orgSse.waitFor(e => e.table === 'staff' && e.eventType === 'UPDATE' && e.recordId === staffId)
        superSse.clear()
        const r2 = await apiReq('PUT', `/staff/${staffId}`, orgToken, { phone: '09998887777' })
        const ev2 = await superSse.waitFor(e => e.table === 'staff' && e.eventType === 'UPDATE' && e.recordId === staffId)
        const ok = r1.status === 200 && r2.status === 200 && Boolean(ev1) && Boolean(ev2) && r2.json?.staff?.phone === '09998887777'
        record(org.name, 'staff', ok, `${r1.status}/${r2.status}, SA->Org=${Boolean(ev1)}, Org->SA=${Boolean(ev2)}`)
      } finally {
        if (staffId) await apiReq('DELETE', `/staff/${staffId}`, superToken)
      }

      // 8. transactions (two-way PATCH status)
      let txInvNo = null
      try {
        const cr = await apiReq('POST', '/transactions', superToken, {
          id: `ML-SYNC-${org.db_key}-${stamp}`,
          orgId: org.id,
          customer: `Walk-in ${org.name}`,
          status: 'Pending',
          lineItems: [{ name: 'Sync Item', qty: 1, price: 100 }],
        })
        txInvNo = cr.json?.transaction?.id
        const txUuid = cr.json?.transaction?.uuid
        orgSse.clear()
        const r1 = await apiReq('PATCH', `/transactions/${txUuid}/status`, superToken, { status: 'Success' })
        const ev1 = await orgSse.waitFor(e => e.table === 'transactions' && e.eventType === 'UPDATE' && e.recordId === txUuid)
        superSse.clear()
        const r2 = await apiReq('PATCH', `/transactions/${txUuid}/status`, orgToken, { status: 'Pending' })
        const ev2 = await superSse.waitFor(e => e.table === 'transactions' && e.eventType === 'UPDATE' && e.recordId === txUuid)
        const ok = r1.status === 200 && r2.status === 200 && Boolean(ev1) && Boolean(ev2)
        record(org.name, 'transactions', ok, `${r1.status}/${r2.status}, SA->Org=${Boolean(ev1)}, Org->SA=${Boolean(ev2)}`)
      } finally {
        if (txInvNo) await apiReq('DELETE', `/transactions/${txInvNo}`, superToken)
      }
    }
  } finally {
    superSse.close()
    for (const sse of orgWatchers.values()) sse.close()
    // Clean up test activity/notification noise created by this run
    await deleteInternalActivityLogsMatching(['%Sync%'])
    await deleteInternalNotificationsMatching([
      '%Sync Staff%',
      '%Sync Product%',
      '%Walk-in Bead Charms%',
      '%Walk-in Crochet Products%',
      '%Walk-in Clay Figurines%',
    ])
    await closeInternalPool()
  }

  const passed = results.filter(r => r.ok).length
  const failed = results.filter(r => !r.ok).length
  console.log(`\nSummary: ${passed}/${results.length} checks PASSED, ${failed} FAILED`)
  if (failed > 0) process.exit(1)
}

run().catch(err => {
  console.error('\n[FAIL] Two-way sync test error:', err)
  process.exit(1)
})
