import pg from 'pg'
import {
  computeInventoryStatus,
  computeProductStatus,
  formatShortDate,
} from '../utils/helpers.js'
import {
  getAllOrgConfigs,
  getSupabase,
  mirrorOrgImageToStorage,
} from './supabase.js'
import { broadcastChange } from './realtime.js'

const SYNC_INTERVAL_MS = 15000
let syncTimer = null
const activeOrgSyncs = new Map()
const realtimeDebounce = new Map()
const pgPools = new Map()
const recentPushSuppress = new Map()

function markRecentPush(orgId, tableName, extId) {
  if (!orgId || !extId) return
  recentPushSuppress.set(`${orgId}:${tableName}:${extId}`, Date.now() + 12000)
}

function isRecentlyPushed(orgId, tableName, extId) {
  const key = `${orgId}:${tableName}:${extId}`
  const until = recentPushSuppress.get(key)
  if (!until) return false
  if (Date.now() > until) {
    recentPushSuppress.delete(key)
    return false
  }
  return true
}

function getPgPool(connectionString) {
  if (!pgPools.has(connectionString)) {
    const pool = new pg.Pool({
      connectionString,
      max: 3,
      idleTimeoutMillis: 60000,
      connectionTimeoutMillis: 10000,
      ssl: { rejectUnauthorized: false },
    })
    pool.on('error', (err) => console.warn('[pg pool]', err.message))
    pgPools.set(connectionString, pool)
  }
  return pgPools.get(connectionString)
}

export async function closeOrgPools() {
  const pools = [...pgPools.values()]
  pgPools.clear()
  await Promise.all(pools.map(p => p.end().catch(() => {})))
}

function makePermsForRole(role) {
  const mods = ['Products', 'Inventory', 'Transactions', 'Customers', 'Reports', 'Staff', 'Settings']
  const perms = {}
  for (const m of mods) {
    if (role === 'Super Admin') perms[m] = { view: true, edit: true, del: true }
    else if (role === 'Manager') perms[m] = { view: true, edit: m !== 'Settings', del: ['Products', 'Inventory'].includes(m) }
    else if (role === 'Inventory Clerk') perms[m] = { view: ['Products', 'Inventory', 'Reports'].includes(m), edit: ['Products', 'Inventory'].includes(m), del: false }
    else if (role === 'Cashier') perms[m] = { view: ['Products', 'Transactions', 'Customers'].includes(m), edit: ['Transactions', 'Customers'].includes(m), del: false }
    else perms[m] = { view: ['Products', 'Inventory', 'Transactions', 'Customers'].includes(m), edit: false, del: false }
  }
  return perms
}

function makeInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
  return (parts[0] || 'ST').slice(0, 2).toUpperCase()
}

function normalizeInventoryStatus(rawStatus, stock, reorder) {
  const s = String(rawStatus || '').trim().toLowerCase()
  if (s === 'out of stock') return 'Out of Stock'
  if (s === 'critical low') return 'Critical Low'
  if (s === 'low stock') return 'Low Stock'
  if (s === 'reorder soon') return 'Reorder Soon'
  if (s === 'sufficient' || s === 'in stock' || s === 'available') {
    return stock > 0 ? computeInventoryStatus(stock, reorder) : 'Sufficient'
  }
  return computeInventoryStatus(stock, reorder)
}

function parseCrochetMaterialStock(row) {
  const qtyRaw = row?.variation_quantity
  if (qtyRaw !== undefined && qtyRaw !== null && String(qtyRaw).trim() !== '') {
    const nums = String(qtyRaw)
      .split(/[,/]+/)
      .map(part => Number(String(part).trim()))
      .filter(n => Number.isFinite(n))
    if (nums.length > 0) {
      return nums.reduce((sum, n) => sum + n, 0)
    }
  }
  try {
    const parsed = typeof row?.material_variation === 'string' && row.material_variation.trim().startsWith('[')
      ? JSON.parse(row.material_variation)
      : (Array.isArray(row?.material_variation) ? row.material_variation : [])
    if (Array.isArray(parsed)) {
      return parsed.reduce((s, v) => s + (Number(v?.quantity ?? v?.qty ?? v?.stock) || 0), 0)
    }
  } catch {}
  return 0
}

function normalizeStaffRole(rawRole) {
  const r = String(rawRole || '').trim().toLowerCase()
  if (r === 'super admin' || r === 'superadmin') return 'Super Admin'
  if (r === 'admin' || r === 'manager' || r === 'org admin') return 'Manager'
  if (r.includes('inventory') || r.includes('clerk')) return 'Inventory Clerk'
  if (r.includes('cashier')) return 'Cashier'
  return 'Staff'
}

const MAX_SYNC_LOGS = 100
const recentSyncLogs = []

export function getRecentSyncLogs() {
  return [...recentSyncLogs]
}

async function writeSyncLog({ orgId = null, orgName = 'All', triggerType = 'interval', direction = 'pull', status = 'success', recordsSynced = 0, details = {}, errorMessage = '' }) {
  recentSyncLogs.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    org_id: orgId,
    org_name: orgName,
    trigger_type: triggerType,
    direction,
    status,
    records_synced: recordsSynced,
    details,
    error_message: errorMessage,
    created_at: new Date().toISOString(),
  })
  if (recentSyncLogs.length > MAX_SYNC_LOGS) {
    recentSyncLogs.length = MAX_SYNC_LOGS
  }
}

export async function ensureOrgRealtimePublications() {
  const targets = [
    ...(process.env.SUPABASE_DB_URL ? [{ label: 'Central', dbUrl: process.env.SUPABASE_DB_URL }] : []),
    ...getAllOrgConfigs().filter(cfg => cfg.dbUrl).map(cfg => ({ label: cfg.orgName, dbUrl: cfg.dbUrl })),
  ]
  for (const { label, dbUrl } of targets) {
    const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } })
    try {
      await client.connect()
      const { rows: tbls } = await client.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'"
      )
      for (const { table_name } of tbls) {
        await client.query(`
          DO $$
          BEGIN
            IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
              IF NOT EXISTS (
                SELECT 1 FROM pg_publication_tables
                WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = '${table_name}'
              ) THEN
                EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.' || quote_ident('${table_name}');
              END IF;
            END IF;
          END $$;
        `).catch(() => {})
      }
    } catch (err) {
      console.warn(`[realtime pub ${label}]`, err.message)
    } finally {
      await client.end().catch(() => {})
    }
  }
}

async function getCentralOrgRow(centralClient, dbKey, fallbackName) {
  const { rows } = await centralClient.query(
    'SELECT * FROM public.organizations WHERE db_key = $1 OR lower(name) = lower($2) ORDER BY created_at ASC LIMIT 1',
    [dbKey, fallbackName]
  )
  return rows[0] || null
}

async function upsertCategory(centralClient, orgRow, categoryName, extSource, extId, changedTables) {
  const name = String(categoryName || '').trim()
  if (!name) return 0
  const { rows: existing } = await centralClient.query(
    `SELECT id, name, external_id FROM public.product_categories
     WHERE org_id = $1 AND ((external_source = $2 AND external_id = $3) OR lower(name) = lower($4))
     LIMIT 1`,
    [orgRow.id, extSource, extId || null, name]
  )
  if (existing.length > 0) {
    const row = existing[0]
    if (row.name !== name || (extId && row.external_id !== extId)) {
      await centralClient.query(
        `UPDATE public.product_categories
            SET name = $1, external_source = COALESCE($2, external_source), external_id = COALESCE($3, external_id), updated_by = $4
          WHERE id = $5`,
        [name, extSource, extId || null, `${extSource}-sync`, row.id]
      )
      changedTables.add('product_categories')
      return 1
    }
    return 0
  }
  await centralClient.query(
    `INSERT INTO public.product_categories (org_id, org_name, name, external_source, external_id, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (org_name, name) DO UPDATE SET external_source = COALESCE(EXCLUDED.external_source, public.product_categories.external_source), external_id = COALESCE(EXCLUDED.external_id, public.product_categories.external_id)`,
    [orgRow.id, orgRow.name, name, extSource, extId || null, `${extSource}-sync`]
  )
  changedTables.add('product_categories')
  return 1
}

async function upsertProduct(centralClient, orgRow, item, changedTables) {
  const { rows: found } = await centralClient.query(
    `SELECT * FROM public.products
      WHERE org_id = $1
        AND ((external_source = $2 AND external_id = $3) OR lower(sku) = lower($4) OR ($3 IS NOT NULL AND lower(name) = lower($5) AND external_id IS NULL))
      LIMIT 1`,
    [orgRow.id, item.externalSource, item.externalId, item.sku, item.name]
  )

  if (found.length > 0) {
    const cur = found[0]
    const same =
      cur.sku === item.sku &&
      cur.name === item.name &&
      cur.category === item.category &&
      (cur.description || '') === (item.description || '') &&
      Number(cur.retail) === Number(item.retail) &&
      Number(cur.cost) === Number(item.cost) &&
      Number(cur.stock) === Number(item.stock) &&
      Number(cur.min_stock) === Number(item.minStock) &&
      cur.status === item.status &&
      (cur.image || '') === (item.image || '') &&
      cur.external_id === item.externalId

    if (same) return 0

    await centralClient.query(
      `UPDATE public.products
          SET sku = $1, org_id = $2, org_name = $3, name = $4, category = $5, description = $6,
              retail = $7, cost = $8, stock = $9, min_stock = $10, status = $11, image = $12,
              external_source = $13, external_id = $14, updated_by = $15
        WHERE id = $16`,
      [
        item.sku, orgRow.id, orgRow.name, item.name, item.category, item.description || '',
        Number(item.retail), Number(item.cost), Number(item.stock), Number(item.minStock),
        item.status, item.image || '', item.externalSource, item.externalId, `${item.externalSource}-sync`, cur.id,
      ]
    )
    changedTables.add('products')
    changedTables.add('inventory_items')
    changedTables.add('organizations')
    return 1
  }

  await centralClient.query(
    `INSERT INTO public.products (sku, org_id, org_name, name, category, description, retail, cost, stock, min_stock, status, image, external_source, external_id, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     ON CONFLICT (sku) DO UPDATE SET
       org_id = EXCLUDED.org_id,
       org_name = EXCLUDED.org_name,
       name = EXCLUDED.name,
       category = EXCLUDED.category,
       description = EXCLUDED.description,
       retail = EXCLUDED.retail,
       cost = EXCLUDED.cost,
       stock = EXCLUDED.stock,
       min_stock = EXCLUDED.min_stock,
       status = EXCLUDED.status,
       image = EXCLUDED.image,
       external_source = EXCLUDED.external_source,
       external_id = EXCLUDED.external_id,
       updated_by = EXCLUDED.updated_by`,
    [
      item.sku, orgRow.id, orgRow.name, item.name, item.category, item.description || '',
      Number(item.retail), Number(item.cost), Number(item.stock), Number(item.minStock),
      item.status, item.image || '', item.externalSource, item.externalId, `${item.externalSource}-sync`,
    ]
  )
  changedTables.add('products')
  changedTables.add('inventory_items')
  changedTables.add('organizations')
  return 1
}

async function upsertInventoryOrMaterial(centralClient, tableName, orgRow, item, changedTables) {
  const isMaterial = tableName === 'raw_materials'
  const { rows: found } = await centralClient.query(
    `SELECT * FROM public.${tableName}
      WHERE org_id = $1
        AND ((external_source = $2 AND external_id = $3) OR lower(sku) = lower($4))
      LIMIT 1`,
    [orgRow.id, item.externalSource, item.externalId, item.sku]
  )

  if (found.length > 0) {
    const cur = found[0]
    const same =
      cur.sku === item.sku &&
      cur.name === item.name &&
      cur.category === item.category &&
      Number(cur.stock) === Number(item.stock) &&
      Number(cur.reorder) === Number(item.reorder) &&
      cur.unit === item.unit &&
      cur.status === item.status &&
      (!isMaterial || (cur.supplier || '') === (item.supplier || '')) &&
      (cur.image || '') === (item.image || '') &&
      cur.external_id === item.externalId

    if (same) return 0

    if (isMaterial) {
      await centralClient.query(
        `UPDATE public.raw_materials
            SET sku = $1, org_id = $2, org_name = $3, name = $4, category = $5,
                stock = $6, reorder = $7, unit = $8, supplier = $9, status = $10,
                audited = $11, image = $12, external_source = $13, external_id = $14, updated_by = $15
          WHERE id = $16`,
        [
          item.sku, orgRow.id, orgRow.name, item.name, item.category,
          Number(item.stock), Number(item.reorder), item.unit, item.supplier || '', item.status,
          item.audited || formatShortDate(), item.image || '', item.externalSource, item.externalId,
          `${item.externalSource}-sync`, cur.id,
        ]
      )
    } else {
      await centralClient.query(
        `UPDATE public.inventory_items
            SET sku = $1, org_id = $2, org_name = $3, name = $4, category = $5,
                stock = $6, reorder = $7, unit = $8, status = $9,
                audited = $10, image = $11, external_source = $12, external_id = $13, updated_by = $14
          WHERE id = $15`,
        [
          item.sku, orgRow.id, orgRow.name, item.name, item.category,
          Number(item.stock), Number(item.reorder), item.unit, item.status,
          item.audited || formatShortDate(), item.image || '', item.externalSource, item.externalId,
          `${item.externalSource}-sync`, cur.id,
        ]
      )
    }
    changedTables.add(tableName)
    return 1
  }

  if (isMaterial) {
    await centralClient.query(
      `INSERT INTO public.raw_materials (sku, org_id, org_name, name, category, stock, reorder, unit, supplier, status, audited, image, external_source, external_id, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT (sku) DO UPDATE SET
         org_id = EXCLUDED.org_id, org_name = EXCLUDED.org_name, name = EXCLUDED.name,
         category = EXCLUDED.category, stock = EXCLUDED.stock, reorder = EXCLUDED.reorder,
         unit = EXCLUDED.unit, supplier = EXCLUDED.supplier, status = EXCLUDED.status,
         image = EXCLUDED.image, external_source = EXCLUDED.external_source, external_id = EXCLUDED.external_id,
         updated_by = EXCLUDED.updated_by`,
      [
        item.sku, orgRow.id, orgRow.name, item.name, item.category,
        Number(item.stock), Number(item.reorder), item.unit, item.supplier || '', item.status,
        item.audited || formatShortDate(), item.image || '', item.externalSource, item.externalId, `${item.externalSource}-sync`,
      ]
    )
  } else {
    await centralClient.query(
      `INSERT INTO public.inventory_items (sku, org_id, org_name, name, category, stock, reorder, unit, status, audited, image, external_source, external_id, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (sku) DO UPDATE SET
         org_id = EXCLUDED.org_id, org_name = EXCLUDED.org_name, name = EXCLUDED.name,
         category = EXCLUDED.category, stock = EXCLUDED.stock, reorder = EXCLUDED.reorder,
         unit = EXCLUDED.unit, status = EXCLUDED.status, image = EXCLUDED.image,
         external_source = EXCLUDED.external_source, external_id = EXCLUDED.external_id,
         updated_by = EXCLUDED.updated_by`,
      [
        item.sku, orgRow.id, orgRow.name, item.name, item.category,
        Number(item.stock), Number(item.reorder), item.unit, item.status,
        item.audited || formatShortDate(), item.image || '', item.externalSource, item.externalId, `${item.externalSource}-sync`,
      ]
    )
  }
  changedTables.add(tableName)
  return 1
}

async function upsertCustomer(centralClient, orgRow, cust, changedTables) {
  if (cust.externalId && isRecentlyPushed(orgRow.id, 'customers', cust.externalId)) return 0
  const email = String(cust.email || '').trim().toLowerCase()
  const { rows: found } = await centralClient.query(
    `SELECT * FROM public.customers
      WHERE (external_refs->>$1 = $2)
         OR (external_source = $1 AND external_id = $2)
         OR ($3 <> '' AND lower(email) = lower($3))
      LIMIT 1`,
    [cust.externalSource, cust.externalId, email]
  )

  if (found.length > 0) {
    const cur = found[0]
    const nextOrgs = Array.from(new Set([...(cur.orgs || []), orgRow.name]))
    const nextOrgIds = Array.from(new Set([...(cur.org_ids || []).map(String), String(orgRow.id)]))
    const curRefs = (cur.external_refs && typeof cur.external_refs === 'object') ? cur.external_refs : {}
    const nextRefs = cust.externalId ? { ...curRefs, [cust.externalSource]: cust.externalId } : curRefs
    const nextPhone = cust.phone ? String(cust.phone) : (nextOrgIds.length > 1 ? (cur.phone || '') : '')
    const nextEmail = email || (cur.email || '')
    const extSource = cur.external_source || cust.externalSource
    const extId = cur.external_id || cust.externalId

    const same =
      cur.name === cust.name &&
      (cur.email || '').toLowerCase() === nextEmail.toLowerCase() &&
      (cur.phone || '') === nextPhone &&
      (!cust.externalId || curRefs[cust.externalSource] === cust.externalId) &&
      nextOrgs.length === (cur.orgs || []).length &&
      nextOrgIds.length === (cur.org_ids || []).length

    if (same) return 0

    await centralClient.query(
      `UPDATE public.customers
          SET name = $1, email = $2, phone = $3,
              org_id = COALESCE(org_id, $4), org_ids = $5::uuid[], orgs = $6,
              external_source = $7, external_id = $8, external_refs = $9::jsonb, updated_by = $10
        WHERE id = $11`,
      [
        cust.name, nextEmail, nextPhone, orgRow.id, nextOrgIds, nextOrgs,
        extSource, extId, JSON.stringify(nextRefs), `${cust.externalSource}-sync`, cur.id,
      ]
    )
    changedTables.add('customers')
    return 1
  }

  const initialRefs = cust.externalId ? { [cust.externalSource]: cust.externalId } : {}
  await centralClient.query(
    `INSERT INTO public.customers (name, email, phone, org_id, org_ids, orgs, last_order, external_source, external_id, external_refs, updated_by)
     VALUES ($1, $2, $3, $4, $5::uuid[], $6, '', $7, $8, $9::jsonb, $10)`,
    [
      cust.name, email, cust.phone || '', orgRow.id, [orgRow.id], [orgRow.name],
      cust.externalSource, cust.externalId, JSON.stringify(initialRefs), `${cust.externalSource}-sync`,
    ]
  )
  changedTables.add('customers')
  return 1
}

async function upsertOrgStaff(centralClient, orgRow, member, changedTables) {
  const email = String(member.email || '').trim().toLowerCase()
  if (!email) return 0
  if (member.externalId && isRecentlyPushed(orgRow.id, 'staff', member.externalId)) return 0
  const { rows: found } = await centralClient.query(
    `SELECT * FROM public.staff
      WHERE (external_refs->>$1 = $2)
         OR (external_source = $1 AND external_id = $2)
         OR lower(email) = lower($3)
      LIMIT 1`,
    [member.externalSource, member.externalId, email]
  )

  if (found.length > 0) {
    const cur = found[0]
    const nextOrgs = Array.from(new Set([...(cur.orgs || []), orgRow.name]))
    const nextOrgIds = Array.from(new Set([...(cur.org_ids || []).map(String), String(orgRow.id)]))
    const curRefs = (cur.external_refs && typeof cur.external_refs === 'object') ? cur.external_refs : {}
    const nextRefs = member.externalId ? { ...curRefs, [member.externalSource]: member.externalId } : curRefs
    const nextPhoto = member.photo || cur.photo || ''
    const extSource = cur.external_source || member.externalSource
    const extId = cur.external_id || member.externalId

    const same =
      cur.name === member.name &&
      (cur.phone || '') === (member.phone || '') &&
      cur.role === member.role &&
      cur.status === member.status &&
      (cur.photo || '') === nextPhoto &&
      (!member.externalId || curRefs[member.externalSource] === member.externalId) &&
      nextOrgs.length === (cur.orgs || []).length &&
      nextOrgIds.length === (cur.org_ids || []).length

    if (same) return 0

    await centralClient.query(
      `UPDATE public.staff
          SET name = $1, phone = COALESCE(NULLIF($2, ''), phone), role = $3, status = $4,
              org_id = COALESCE(org_id, $5), org_ids = $6::uuid[], orgs = $7,
              photo = $8, external_source = $9, external_id = $10, external_refs = $11::jsonb, updated_by = $12
        WHERE id = $13`,
      [
        member.name, member.phone || '', member.role, member.status, orgRow.id, nextOrgIds, nextOrgs,
        nextPhoto, extSource, extId, JSON.stringify(nextRefs), `${member.externalSource}-sync`, cur.id,
      ]
    )
    changedTables.add('staff')
    return 1
  }

  const { rows: codeRows } = await centralClient.query('SELECT staff_code FROM public.staff')
  const used = new Set(codeRows.map(r => r.staff_code))
  let n = 1
  while (used.has(`ML-STF-${String(n).padStart(3, '0')}`)) n += 1
  const code = `ML-STF-${String(n).padStart(3, '0')}`
  const initialRefs = member.externalId ? { [member.externalSource]: member.externalId } : {}

  await centralClient.query(
    `INSERT INTO public.staff (staff_code, name, email, phone, address, role, org_id, org_ids, orgs, status, employment, hired, avatar, photo, perms, last_login, external_source, external_id, external_refs, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::uuid[], $9, $10, 'Full-time', $11, $12, $13, $14::jsonb, $15, $16, $17, $18::jsonb, $19)`,
    [
      code, member.name, email, member.phone || '', member.address || '', member.role,
      orgRow.id, [orgRow.id], [orgRow.name], member.status || 'Active',
      member.hired || new Date().toISOString().slice(0, 10),
      makeInitials(member.name), member.photo || '', JSON.stringify(makePermsForRole(member.role)),
      member.lastLogin ? new Date(member.lastLogin).toISOString().slice(0, 10) : 'Never',
      member.externalSource, member.externalId, JSON.stringify(initialRefs), `${member.externalSource}-sync`,
    ]
  )
  changedTables.add('staff')
  return 1
}

async function upsertTransaction(centralClient, orgRow, tx, changedTables) {
  let resolvedCustomerId = null
  if (tx.customerExtId) {
    const { rows: byExt } = await centralClient.query(
      `SELECT id FROM public.customers
        WHERE (external_refs->>$1 = $2) OR (external_source = $1 AND external_id = $2)
        LIMIT 1`,
      [tx.externalSource, String(tx.customerExtId)]
    )
    resolvedCustomerId = byExt[0]?.id || null
  }
  if (!resolvedCustomerId && tx.customerEmail) {
    const { rows: byEmail } = await centralClient.query(
      'SELECT id FROM public.customers WHERE lower(email) = lower($1) LIMIT 1',
      [tx.customerEmail]
    )
    resolvedCustomerId = byEmail[0]?.id || null
  }
  if (!resolvedCustomerId && tx.customerName) {
    const { rows: byName } = await centralClient.query(
      'SELECT id FROM public.customers WHERE lower(name) = lower($1) LIMIT 1',
      [tx.customerName]
    )
    resolvedCustomerId = byName[0]?.id || null
  }

  const { rows: found } = await centralClient.query(
    `SELECT * FROM public.transactions
      WHERE org_id = $1 AND ((external_source = $2 AND external_id = $3) OR invoice_no = $4)
      LIMIT 1`,
    [orgRow.id, tx.externalSource, tx.externalId, tx.invoiceNo]
  )

  const insertMissingLineItems = async (txId) => {
    if (!txId || !Array.isArray(tx.items) || tx.items.length === 0) return false
    const { rows: existingItems } = await centralClient.query('SELECT COUNT(*)::int AS c FROM public.transaction_items WHERE transaction_id = $1', [txId])
    if ((existingItems[0]?.c || 0) > 0) return false
    for (const it of tx.items) {
      const lookupName = it.lookupProductName || it.productName || ''
      const { rows: prodMatch } = await centralClient.query(
        'SELECT id FROM public.products WHERE org_id = $1 AND lower(name) = lower($2) LIMIT 1',
        [orgRow.id, lookupName]
      )
      await centralClient.query(
        `INSERT INTO public.transaction_items (transaction_id, product_id, product_name, division, qty, unit_price, line_total)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [txId, prodMatch[0]?.id || null, it.productName, orgRow.name, it.qty, it.unitPrice, it.lineTotal]
      )
    }
    return true
  }

  if (found.length > 0) {
    const cur = found[0]
    const nextCustId = resolvedCustomerId || cur.customer_id || null
    const same =
      cur.status === tx.status &&
      Number(cur.amount) === Number(tx.amount) &&
      cur.customer_name === tx.customerName &&
      cur.product_summary === tx.productSummary &&
      (cur.customer_id || null) === nextCustId &&
      (cur.payment_method || '') === (tx.paymentMethod || '') &&
      cur.external_id === tx.externalId

    const insertedItems = await insertMissingLineItems(cur.id)
    if (same && !insertedItems) return 0

    if (!same) {
      await centralClient.query(
        `UPDATE public.transactions
            SET status = $1, amount = $2, subtotal = $3, tax_amount = $4, customer_id = $5, customer_name = $6,
                product_summary = $7, items_count = $8, payment_method = $9,
                external_source = $10, external_id = $11, updated_by = $12
          WHERE id = $13`,
        [
          tx.status, tx.amount, tx.subtotal, tx.taxAmount, nextCustId, tx.customerName,
          tx.productSummary, tx.itemsCount, tx.paymentMethod, tx.externalSource, tx.externalId,
          `${tx.externalSource}-sync`, cur.id,
        ]
      )
    }
    changedTables.add('transactions')
    changedTables.add('organizations')
    return 1
  }

  const taxRate = Number(orgRow.tax ?? 12)
  const { rows: txIns } = await centralClient.query(
    `INSERT INTO public.transactions (invoice_no, org_id, org_name, customer_id, customer_name, product_summary, division, tx_date, items_count, subtotal, tax_rate, tax_amount, amount, payment_method, status, external_source, external_id, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
     ON CONFLICT (invoice_no) DO UPDATE SET
       customer_id = COALESCE(EXCLUDED.customer_id, public.transactions.customer_id),
       status = EXCLUDED.status,
       amount = EXCLUDED.amount,
       subtotal = EXCLUDED.subtotal,
       tax_amount = EXCLUDED.tax_amount,
       customer_name = EXCLUDED.customer_name,
       product_summary = EXCLUDED.product_summary,
       items_count = EXCLUDED.items_count,
       payment_method = EXCLUDED.payment_method,
       external_source = EXCLUDED.external_source,
       external_id = EXCLUDED.external_id,
       updated_by = EXCLUDED.updated_by
     RETURNING id`,
    [
      tx.invoiceNo, orgRow.id, orgRow.name, resolvedCustomerId, tx.customerName,
      tx.productSummary, orgRow.name, tx.txDate, tx.itemsCount, tx.subtotal,
      Number.isFinite(taxRate) ? taxRate : 12, tx.taxAmount,
      tx.amount, tx.paymentMethod, tx.status, tx.externalSource, tx.externalId, `${tx.externalSource}-sync`,
    ]
  )
  await insertMissingLineItems(txIns[0]?.id)
  changedTables.add('transactions')
  changedTables.add('organizations')
  return 1
}

async function reconcileDeletedExternalRows(centralClient, tableName, orgRow, extSource, activeExternalIds, changedTables, singleOrgScoped = true, pullStartedAt = null) {
  const cutoffSql = pullStartedAt ? ' AND created_at < $3' : ''
  const query = singleOrgScoped
    ? `SELECT id, external_id FROM public.${tableName} WHERE org_id = $1 AND external_source = $2 AND external_id IS NOT NULL${cutoffSql}`
    : `SELECT id, external_id FROM public.${tableName} WHERE ($1::uuid = org_id OR $1::uuid = ANY(org_ids)) AND external_source = $2 AND external_id IS NOT NULL${cutoffSql}`
  const params = pullStartedAt ? [orgRow.id, extSource, pullStartedAt] : [orgRow.id, extSource]
  const { rows } = await centralClient.query(query, params)
  let removed = 0
  for (const r of rows) {
    const extId = String(r.external_id)
    if (!activeExternalIds.has(extId) && !isRecentlyPushed(orgRow.id, tableName, extId)) {
      await centralClient.query(`DELETE FROM public.${tableName} WHERE id = $1`, [r.id])
      removed += 1
      changedTables.add(tableName)
    }
  }
  return removed
}

async function reconcileMultiOrgExternalRows(centralClient, tableName, orgRow, extSource, activeExternalIds, changedTables, pullStartedAt = null) {
  const cutoffSql = pullStartedAt ? ' AND created_at < $3' : ''
  const query = `
    SELECT id, org_id, org_ids, orgs, external_source, external_id, external_refs
      FROM public.${tableName}
     WHERE (external_refs ? $1 OR (($2::uuid = org_id OR $2::uuid = ANY(org_ids)) AND external_source = $1 AND external_id IS NOT NULL))${cutoffSql}
  `
  const params = pullStartedAt ? [extSource, orgRow.id, pullStartedAt] : [extSource, orgRow.id]
  const { rows } = await centralClient.query(query, params)
  let updated = 0
  for (const r of rows) {
    const refs = (r.external_refs && typeof r.external_refs === 'object') ? r.external_refs : {}
    const extId = refs[extSource] || (r.external_source === extSource ? r.external_id : null)
    if (!extId) continue
    const extIdStr = String(extId)
    if (activeExternalIds.has(extIdStr) || isRecentlyPushed(orgRow.id, tableName, extIdStr)) continue

    const nextRefs = { ...refs }
    delete nextRefs[extSource]
    const nextOrgIds = (r.org_ids || []).map(String).filter(id => id !== String(orgRow.id))
    const nextOrgs = (r.orgs || []).filter(o => o !== orgRow.name)

    if (nextOrgIds.length === 0) {
      await centralClient.query(`DELETE FROM public.${tableName} WHERE id = $1`, [r.id])
    } else {
      const remainingEntries = Object.entries(nextRefs)
      const fallbackSrc = remainingEntries[0]?.[0] || null
      const fallbackId = remainingEntries[0]?.[1] || null
      await centralClient.query(
        `UPDATE public.${tableName}
            SET org_id = $1::uuid, org_ids = $2::uuid[], orgs = $3,
                external_source = $4, external_id = $5, external_refs = $6::jsonb, updated_by = $7
          WHERE id = $8`,
        [nextOrgIds[0], nextOrgIds, nextOrgs, fallbackSrc, fallbackId, JSON.stringify(nextRefs), `${extSource}-sync`, r.id]
      )
    }
    updated += 1
    changedTables.add(tableName)
  }
  return updated
}

async function reconcileOrgCategories(centralClient, orgRow, activeCategoryNames, changedTables, pullStartedAt = null) {
  const { rows } = pullStartedAt
    ? await centralClient.query(
        'SELECT id, name, external_id FROM public.product_categories WHERE org_id = $1 AND created_at < $2',
        [orgRow.id, pullStartedAt]
      )
    : await centralClient.query(
        'SELECT id, name, external_id FROM public.product_categories WHERE org_id = $1',
        [orgRow.id]
      )
  let removed = 0
  for (const r of rows) {
    const nameLower = String(r.name || '').trim().toLowerCase()
    const extId = r.external_id ? String(r.external_id) : ''
    if (
      !activeCategoryNames.has(nameLower) &&
      !isRecentlyPushed(orgRow.id, 'product_categories', nameLower) &&
      (!extId || !isRecentlyPushed(orgRow.id, 'product_categories', extId))
    ) {
      await centralClient.query('DELETE FROM public.product_categories WHERE id = $1', [r.id])
      removed += 1
      changedTables.add('product_categories')
    }
  }
  return removed
}

async function recalcCustomerStats(centralClient, orgRow, changedTables) {
  const { rows: custRows } = await centralClient.query(
    'SELECT id, name, orders, total, last_order FROM public.customers WHERE $1::uuid = org_id OR $1::uuid = ANY(org_ids)',
    [orgRow.id]
  )
  let updated = 0
  for (const c of custRows) {
    const { rows: aggRows } = await centralClient.query(
      `SELECT COUNT(*)::int AS orders,
              COALESCE(ROUND(SUM(amount)::numeric, 2), 0) AS total,
              MAX(tx_date) AS last_order
         FROM public.transactions
        WHERE status <> 'Failed'
          AND (customer_id = $1 OR (customer_id IS NULL AND lower(customer_name) = lower($2)))`,
      [c.id, c.name || '']
    )
    const agg = aggRows[0] || { orders: 0, total: 0, last_order: null }
    const nextOrders = Number(agg.orders || 0)
    const nextTotal = Math.round(Number(agg.total || 0) * 100) / 100
    const nextLast = agg.last_order || ''
    const curTotal = Math.round(Number(c.total || 0) * 100) / 100
    if (Number(c.orders || 0) !== nextOrders || curTotal !== nextTotal || (c.last_order || '') !== nextLast) {
      await centralClient.query(
        'UPDATE public.customers SET orders = $1, total = $2, last_order = $3 WHERE id = $4',
        [nextOrders, nextTotal, nextLast, c.id]
      )
      changedTables.add('customers')
      updated += 1
    }
  }
  return updated
}

async function pullBeadOrg(centralClient, orgClient, orgRow, cfg, changedTables, pullStartedAt = null) {
  let count = 0
  const { rows: tbls } = await orgClient.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'")
  const has = new Set(tbls.map(t => t.table_name))
  const activeCatNames = new Set()

  if (has.has('product_categories')) {
    const { rows: cats } = await orgClient.query('SELECT * FROM public.product_categories')
    for (const c of cats) {
      const catName = String(c.name || '').trim()
      if (!catName) continue
      activeCatNames.add(catName.toLowerCase())
      count += await upsertCategory(centralClient, orgRow, catName, 'bead', `cat-${c.id}`, changedTables)
    }
  }

  if (has.has('products')) {
    const { rows: prods } = await orgClient.query('SELECT * FROM public.products ORDER BY id ASC')
    const seen = new Set()
    for (const p of prods) {
      const extId = String(p.id)
      seen.add(extId)
      const stock = Number(p.stock ?? 0)
      const minStock = Number(p.min_stock ?? p.reorder_level ?? orgRow.threshold ?? 10)
      const image = await mirrorOrgImageToStorage(p.image || '', 'products', 'bead')
      const prodCat = String(p.category || '').trim()
      if (prodCat) {
        activeCatNames.add(prodCat.toLowerCase())
        count += await upsertCategory(centralClient, orgRow, prodCat, 'bead', `name:${prodCat.toLowerCase()}`, changedTables)
      }
      count += await upsertProduct(centralClient, orgRow, {
        externalSource: 'bead',
        externalId: extId,
        sku: p.sku || `BC-${extId}`,
        name: p.name,
        category: prodCat || 'General',
        description: p.description || '',
        retail: Number(p.retail ?? p.price ?? 0),
        cost: Number(p.cost ?? 0),
        stock,
        minStock,
        status: computeProductStatus(stock, minStock),
        image,
      }, changedTables)
    }
    count += await reconcileDeletedExternalRows(centralClient, 'products', orgRow, 'bead', seen, changedTables, true, pullStartedAt)
  }

  count += await reconcileOrgCategories(centralClient, orgRow, activeCatNames, changedTables, pullStartedAt)

  if (has.has('inventory_items')) {
    const { rows } = await orgClient.query('SELECT * FROM public.inventory_items')
    const seen = new Set()
    for (const r of rows) {
      const extId = String(r.id)
      seen.add(extId)
      const stock = Number(r.stock ?? 0)
      const reorder = Number(r.reorder ?? 10)
      const image = await mirrorOrgImageToStorage(r.image || '', 'inventory_items', 'bead')
      count += await upsertInventoryOrMaterial(centralClient, 'inventory_items', orgRow, {
        externalSource: 'bead',
        externalId: extId,
        sku: r.sku || `BC-INV-${extId.slice(0, 6)}`,
        name: r.name,
        category: r.category || 'General',
        stock,
        reorder,
        unit: r.unit || 'units',
        status: computeInventoryStatus(stock, reorder),
        audited: r.audited,
        image,
      }, changedTables)
    }
    count += await reconcileDeletedExternalRows(centralClient, 'inventory_items', orgRow, 'bead', seen, changedTables, true, pullStartedAt)
  }

  if (has.has('materials')) {
    const { rows } = await orgClient.query('SELECT * FROM public.materials')
    const seen = new Set()
    for (const r of rows) {
      const extId = String(r.id)
      seen.add(extId)
      const stock = Number(r.stock ?? 0)
      const reorder = Number(r.reorder ?? 10)
      const image = await mirrorOrgImageToStorage(r.image || '', 'materials', 'bead')
      count += await upsertInventoryOrMaterial(centralClient, 'raw_materials', orgRow, {
        externalSource: 'bead',
        externalId: extId,
        sku: r.sku || `BC-MAT-${extId.slice(0, 6)}`,
        name: r.name,
        category: r.category || 'Beads',
        stock,
        reorder,
        unit: r.unit || 'packs',
        supplier: r.supplier || '',
        status: computeInventoryStatus(stock, reorder),
        audited: r.audited,
        image,
      }, changedTables)
    }
    count += await reconcileDeletedExternalRows(centralClient, 'raw_materials', orgRow, 'bead', seen, changedTables, true, pullStartedAt)
  }

  if (has.has('users')) {
    const { rows: users } = await orgClient.query('SELECT * FROM public.users ORDER BY id ASC')
    const seenCust = new Set()
    const seenStaff = new Set()
    for (const u of users) {
      const extId = `user-${u.id}`
      const roleLower = String(u.role || 'customer').toLowerCase()
      if (roleLower === 'customer') {
        seenCust.add(extId)
        count += await upsertCustomer(centralClient, orgRow, {
          externalSource: 'bead',
          externalId: extId,
          name: u.name,
          email: u.email,
          phone: u.phone || '',
        }, changedTables)
      } else {
        seenStaff.add(extId)
        const photo = await mirrorOrgImageToStorage(u.avatar || '', 'staff-avatars', 'bead')
        count += await upsertOrgStaff(centralClient, orgRow, {
          externalSource: 'bead',
          externalId: extId,
          name: u.name,
          email: u.email,
          phone: u.phone || '',
          role: normalizeStaffRole(u.role),
          status: String(u.status || 'Active').toLowerCase() === 'inactive' ? 'Inactive' : 'Active',
          photo: /^(https?:\/\/|data:)/i.test(photo) ? photo : '',
        }, changedTables)
      }
    }
    count += await reconcileMultiOrgExternalRows(centralClient, 'customers', orgRow, 'bead', seenCust, changedTables, pullStartedAt)
    count += await reconcileMultiOrgExternalRows(centralClient, 'staff', orgRow, 'bead', seenStaff, changedTables, pullStartedAt)
  }

  if (has.has('orders')) {
    const { rows: orders } = await orgClient.query('SELECT * FROM public.orders ORDER BY id ASC')
    const { rows: orderItems } = has.has('order_items') ? await orgClient.query('SELECT * FROM public.order_items ORDER BY id ASC') : { rows: [] }
    const seenTx = new Set()
    for (const ord of orders) {
      const extId = `order-${ord.id}`
      seenTx.add(extId)
      const items = orderItems.filter(i => String(i.order_id) === String(ord.id))
      const pay = String(ord.payment_status || '').toLowerCase()
      const os = String(ord.order_status || '').toLowerCase()
      const status = (['cancelled', 'canceled', 'failed', 'refunded'].includes(os) || ['failed', 'refunded'].includes(pay)) ? 'Failed'
        : (pay === 'paid' || ['delivered', 'completed', 'shipped'].includes(os)) ? 'Success' : 'Pending'
      const qty = items.reduce((s, i) => s + Number(i.quantity || 1), 0) || 1
      const summary = items.length > 1 ? `${items[0].product_name} (+${items.length - 1} more)` : (items[0]?.product_name || 'Order Items')
      const amount = Number(ord.total || 0)
      const subtotal = Math.round((amount / 1.12) * 100) / 100
      const taxAmount = Math.round((amount - subtotal) * 100) / 100
      const txDate = ord.placed_at ? new Date(ord.placed_at).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10)

      count += await upsertTransaction(centralClient, orgRow, {
        externalSource: 'bead',
        externalId: extId,
        invoiceNo: ord.order_number,
        customerExtId: ord.user_id != null ? `user-${ord.user_id}` : null,
        customerEmail: ord.customer_email || '',
        customerName: ord.customer_name || 'Customer',
        productSummary: summary,
        txDate,
        itemsCount: qty,
        subtotal,
        taxAmount,
        amount,
        paymentMethod: ord.payment_method || 'Cash',
        status,
        items: items.map(i => ({
          productName: i.product_name,
          qty: Number(i.quantity || 1),
          unitPrice: Number(i.unit_price || 0),
          lineTotal: Number(i.line_total || 0),
        })),
      }, changedTables)
    }
    count += await reconcileDeletedExternalRows(centralClient, 'transactions', orgRow, 'bead', seenTx, changedTables, true, pullStartedAt)
  }

  count += await recalcCustomerStats(centralClient, orgRow, changedTables)
  return count
}

async function pullCrochetOrg(centralClient, orgClient, orgRow, cfg, changedTables, pullStartedAt = null) {
  let count = 0
  const { rows: tbls } = await orgClient.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'")
  const has = new Set(tbls.map(t => t.table_name))
  const seenProdExtIds = new Set()
  const activeCatNames = new Set()

  if (has.has('product_categories')) {
    const { rows } = await orgClient.query('SELECT * FROM public.product_categories')
    for (const c of rows) {
      const catName = String(c.name || '').trim()
      if (!catName) continue
      activeCatNames.add(catName.toLowerCase())
      count += await upsertCategory(centralClient, orgRow, catName, 'crochet', `cat-${c.id}`, changedTables)
    }
  }

  const fgStockByProdId = new Map()
  if (has.has('finished_goods')) {
    const { rows: fgRows } = await orgClient.query('SELECT product_id, variation_quantity FROM public.finished_goods')
    for (const fg of fgRows) {
      const pid = String(fg.product_id || '').trim()
      if (!pid) continue
      fgStockByProdId.set(pid, (fgStockByProdId.get(pid) || 0) + (Number(fg.variation_quantity) || 0))
    }
  }

  const pmNameById = new Map()
  if (has.has('product_management')) {
    const { rows } = await orgClient.query('SELECT * FROM public.product_management ORDER BY product_id ASC')
    for (const r of rows) {
      pmNameById.set(String(r.product_id), r.product_name)
      const extId = `pm-${r.product_id}`
      seenProdExtIds.add(extId)
      const vars = Array.isArray(r.variation_details) ? r.variation_details : []
      const stock = fgStockByProdId.has(String(r.product_id))
        ? fgStockByProdId.get(String(r.product_id))
        : vars.reduce((s, v) => s + (Number(v.quantity) || 0), 0)
      const minStock = Number(r.lowstock_thereshold || orgRow.threshold || 10)
      const image = await mirrorOrgImageToStorage(r.product_image || '', 'products', 'crochet')
      const prodCat = String(r.product_category || '').trim()
      if (prodCat) {
        activeCatNames.add(prodCat.toLowerCase())
        count += await upsertCategory(centralClient, orgRow, prodCat, 'crochet', `name:${prodCat.toLowerCase()}`, changedTables)
      }
      count += await upsertProduct(centralClient, orgRow, {
        externalSource: 'crochet',
        externalId: extId,
        sku: r.product_sku || `CRP-${r.product_id}`,
        name: r.product_name,
        category: prodCat || 'General',
        description: r.product_description || '',
        retail: Number(r.product_price || 0),
        cost: 0,
        stock,
        minStock,
        status: computeProductStatus(stock, minStock),
        image,
      }, changedTables)
    }
  }

  if (has.has('products')) {
    const { rows } = await orgClient.query('SELECT * FROM public.products')
    for (const p of rows) {
      const extId = `prod-${p.id}`
      seenProdExtIds.add(extId)
      const stock = Number(p.stock ?? 0)
      const minStock = Number(p.min_stock ?? orgRow.threshold ?? 10)
      const image = await mirrorOrgImageToStorage(p.image || '', 'products', 'crochet')
      const prodCat = String(p.category || '').trim()
      if (prodCat) {
        activeCatNames.add(prodCat.toLowerCase())
        count += await upsertCategory(centralClient, orgRow, prodCat, 'crochet', `name:${prodCat.toLowerCase()}`, changedTables)
      }
      count += await upsertProduct(centralClient, orgRow, {
        externalSource: 'crochet',
        externalId: extId,
        sku: p.sku || `CR-${String(p.id).slice(0, 6)}`,
        name: p.name,
        category: prodCat || 'General',
        description: p.description || '',
        retail: Number(p.retail ?? 0),
        cost: Number(p.cost ?? 0),
        stock,
        minStock,
        status: computeProductStatus(stock, minStock),
        image,
      }, changedTables)
    }
  }
  if (has.has('product_management') || has.has('products')) {
    count += await reconcileDeletedExternalRows(centralClient, 'products', orgRow, 'crochet', seenProdExtIds, changedTables, true, pullStartedAt)
  }
  count += await reconcileOrgCategories(centralClient, orgRow, activeCatNames, changedTables, pullStartedAt)

  if (has.has('inventory_items')) {
    const { rows } = await orgClient.query('SELECT * FROM public.inventory_items')
    const seen = new Set()
    for (const r of rows) {
      const extId = String(r.id)
      seen.add(extId)
      const stock = Number(r.stock ?? 0)
      const reorder = Number(r.reorder ?? 10)
      const image = await mirrorOrgImageToStorage(r.image || '', 'inventory_items', 'crochet')
      count += await upsertInventoryOrMaterial(centralClient, 'inventory_items', orgRow, {
        externalSource: 'crochet',
        externalId: extId,
        sku: r.sku || `CR-INV-${extId.slice(0, 6)}`,
        name: r.name,
        category: r.category || 'General',
        stock,
        reorder,
        unit: r.unit || 'units',
        status: computeInventoryStatus(stock, reorder),
        audited: r.audited,
        image,
      }, changedTables)
    }
    count += await reconcileDeletedExternalRows(centralClient, 'inventory_items', orgRow, 'crochet', seen, changedTables, true, pullStartedAt)
  }

  if (has.has('materials')) {
    const { rows } = await orgClient.query('SELECT * FROM public.materials')
    const seen = new Set()
    for (const r of rows) {
      const extId = String(r.id)
      seen.add(extId)
      const stock = Number(r.stock ?? 0)
      const reorder = Number(r.reorder ?? 10)
      const image = await mirrorOrgImageToStorage(r.image || '', 'materials', 'crochet')
      count += await upsertInventoryOrMaterial(centralClient, 'raw_materials', orgRow, {
        externalSource: 'crochet',
        externalId: extId,
        sku: r.sku || `CR-MAT-${extId.slice(0, 6)}`,
        name: r.name,
        category: r.category || 'Yarn',
        stock,
        reorder,
        unit: r.unit || 'packs',
        supplier: r.supplier || '',
        status: computeInventoryStatus(stock, reorder),
        audited: r.audited,
        image,
      }, changedTables)
    }
    count += await reconcileDeletedExternalRows(centralClient, 'raw_materials', orgRow, 'crochet', seen, changedTables, true, pullStartedAt)
  }

  if (has.has('raw_materials')) {
    const { rows } = await orgClient.query('SELECT * FROM public.raw_materials ORDER BY id ASC')
    const seen = new Set()
    for (const r of rows) {
      const extId = `rm-${r.id}`
      seen.add(extId)
      const reorder = Number(r['re-order_level'] ?? 10)
      const image = await mirrorOrgImageToStorage(r.material_image || '', 'materials', 'crochet')
      const varStock = parseCrochetMaterialStock(r)
      const unit = String(r.material_unit || '').trim() || 'packs'
      count += await upsertInventoryOrMaterial(centralClient, 'raw_materials', orgRow, {
        externalSource: 'crochet',
        externalId: extId,
        sku: r.material_SKU || `CR-RM-${r.id}`,
        name: r.material_name,
        category: r.material_category || 'Yarn',
        stock: varStock,
        reorder,
        unit,
        supplier: '',
        status: normalizeInventoryStatus(r.status, varStock, reorder),
        image,
      }, changedTables)
    }
    count += await reconcileDeletedExternalRows(centralClient, 'raw_materials', orgRow, 'crochet', seen, changedTables, true, pullStartedAt)
  }

  const custById = new Map()
  if (has.has('customer_management')) {
    const { rows: custs } = await orgClient.query('SELECT * FROM public.customer_management ORDER BY customer_id ASC')
    const seenCust = new Set()
    for (const c of custs) {
      const extId = `cm-${c.customer_id}`
      seenCust.add(extId)
      custById.set(String(c.customer_id), c)
      count += await upsertCustomer(centralClient, orgRow, {
        externalSource: 'crochet',
        externalId: extId,
        name: c.customer_name || c.customer_email || 'Customer',
        email: c.customer_email || '',
        phone: c.customer_number || '',
      }, changedTables)
    }
    count += await reconcileMultiOrgExternalRows(centralClient, 'customers', orgRow, 'crochet', seenCust, changedTables, pullStartedAt)
  }

  if (has.has('staff_management')) {
    const { rows: staffRows } = await orgClient.query('SELECT * FROM public.staff_management ORDER BY staff_id ASC')
    const seenStaff = new Set()
    for (const r of staffRows) {
      const extId = `sm-${r.staff_id}`
      seenStaff.add(extId)
      count += await upsertOrgStaff(centralClient, orgRow, {
        externalSource: 'crochet',
        externalId: extId,
        name: r.full_name || r.email || 'Staff',
        email: r.email || '',
        phone: r.contact_number || '',
        role: normalizeStaffRole(r.position),
        status: 'Active',
      }, changedTables)
    }
    count += await reconcileMultiOrgExternalRows(centralClient, 'staff', orgRow, 'crochet', seenStaff, changedTables, pullStartedAt)
  }

  if (has.has('transactions')) {
    const { rows: txCols } = await orgClient.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'transactions'"
    )
    const txColSet = new Set(txCols.map(c => c.column_name))
    const seenTx = new Set()

    if (txColSet.has('transaction_id')) {
      const { rows: txs } = await orgClient.query('SELECT * FROM public.transactions ORDER BY created_at ASC, transaction_id ASC')
      const { rows: details } = has.has('transaction_details')
        ? await orgClient.query('SELECT * FROM public.transaction_details ORDER BY detail_id ASC')
        : { rows: [] }

      const taxRate = Number(orgRow.tax || 12)
      for (const t of txs) {
        const extId = `txn-${t.transaction_id}`
        seenTx.add(extId)
        const invoiceNo = String(t.txn_code || '').trim() || `CR-TXN-${t.transaction_id}`
        const cust = t.customer_id != null ? custById.get(String(t.customer_id)) : null
        const matchingDetails = details.filter(d => String(d.transaction_id) === String(t.transaction_id))
        const lineItems = matchingDetails.map(d => {
          const baseName = pmNameById.get(String(d.product_id)) || 'Crochet Product'
          const displayName = d.variation_name ? `${baseName} (${d.variation_name})` : baseName
          const qty = Number(d.quantity || 1)
          const unitPrice = Number(d.unit_price || 0)
          return {
            productName: displayName,
            lookupProductName: baseName,
            qty,
            unitPrice,
            lineTotal: Math.round(qty * unitPrice * 100) / 100,
          }
        })
        const itemsCount = lineItems.reduce((s, li) => s + li.qty, 0) || 1
        const productSummary = lineItems.length > 1
          ? `${lineItems[0].productName} (+${lineItems.length - 1} more)`
          : (lineItems[0]?.productName || 'Crochet Order')
        const amount = Number(t.total_amount ?? t.payment_amount ?? 0)
        const subtotal = Math.round((amount / (1 + taxRate / 100)) * 100) / 100
        const taxAmount = Math.round((amount - subtotal) * 100) / 100
        const os = String(t.order_status || '').trim().toLowerCase()
        const status = ['cancelled', 'canceled', 'failed', 'refunded', 'void'].includes(os)
          ? 'Failed'
          : ['delivered', 'completed', 'paid', 'success', 'shipped'].includes(os)
            ? 'Success'
            : 'Pending'
        const txDate = t.created_at ? new Date(t.created_at).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10)

        count += await upsertTransaction(centralClient, orgRow, {
          externalSource: 'crochet',
          externalId: extId,
          invoiceNo,
          customerExtId: t.customer_id != null ? `cm-${t.customer_id}` : null,
          customerEmail: cust?.customer_email || '',
          customerName: cust?.customer_name || 'Customer',
          productSummary,
          txDate,
          itemsCount,
          subtotal,
          taxAmount,
          amount,
          paymentMethod: t.payment_method || 'Cash',
          status,
          items: lineItems,
        }, changedTables)
      }
    } else {
      const { rows: txs } = await orgClient.query('SELECT * FROM public.transactions ORDER BY created_at ASC')
      const { rows: items } = has.has('transaction_items') ? await orgClient.query('SELECT * FROM public.transaction_items') : { rows: [] }
      for (const t of txs) {
        const extId = String(t.id)
        seenTx.add(extId)
        const lineItems = items.filter(i => String(i.transaction_id) === extId)
        count += await upsertTransaction(centralClient, orgRow, {
          externalSource: 'crochet',
          externalId: extId,
          invoiceNo: t.invoice_no,
          customerEmail: '',
          customerName: t.customer_name || 'Customer',
          productSummary: t.product_summary || 'Order Items',
          txDate: t.tx_date || new Date().toISOString().slice(0, 10),
          itemsCount: Number(t.items_count || 1),
          subtotal: Number(t.subtotal || t.amount || 0),
          taxAmount: Number(t.tax_amount || 0),
          amount: Number(t.amount || 0),
          paymentMethod: t.payment_method || 'Cash',
          status: ['Success', 'Pending', 'Failed'].includes(t.status) ? t.status : 'Pending',
          items: lineItems.map(li => ({
            productName: li.product_name,
            qty: Number(li.qty || 1),
            unitPrice: Number(li.unit_price || 0),
            lineTotal: Number(li.line_total || 0),
          })),
        }, changedTables)
      }
    }
    count += await reconcileDeletedExternalRows(centralClient, 'transactions', orgRow, 'crochet', seenTx, changedTables, true, pullStartedAt)
  }

  count += await recalcCustomerStats(centralClient, orgRow, changedTables)
  return count
}

async function pullClayOrg(centralClient, orgClient, orgRow, cfg, changedTables, pullStartedAt = null) {
  let count = 0
  const { rows: tbls } = await orgClient.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'")
  const has = new Set(tbls.map(t => t.table_name))

  const catById = new Map()
  const activeCatNames = new Set()
  if (has.has('categories')) {
    const { rows: cats } = await orgClient.query('SELECT * FROM public.categories WHERE coalesce(is_active, true) = true ORDER BY created_at ASC')
    const seenCats = new Set()
    for (const c of cats) {
      const extId = String(c.category_id)
      const catName = String(c.category_name || '').trim()
      if (!catName) continue
      seenCats.add(extId)
      catById.set(extId, catName)
      activeCatNames.add(catName.toLowerCase())
      count += await upsertCategory(centralClient, orgRow, catName, 'clay', extId, changedTables)
    }
    count += await reconcileDeletedExternalRows(centralClient, 'product_categories', orgRow, 'clay', seenCats, changedTables, true, pullStartedAt)
    count += await reconcileOrgCategories(centralClient, orgRow, activeCatNames, changedTables, pullStartedAt)
  }

  if (has.has('products')) {
    const { rows: prods } = await orgClient.query('SELECT * FROM public.products ORDER BY created_at ASC')
    const seen = new Set()
    for (const p of prods) {
      const extId = String(p.product_id)
      seen.add(extId)
      const category = catById.get(String(p.category_id)) || 'General'
      const stock = p.stock_quantity !== null && p.stock_quantity !== undefined ? Number(p.stock_quantity) : (p.is_available === false ? 0 : 15)
      const minStock = Number(p.low_stock_threshold ?? orgRow.threshold ?? 5)
      const status = p.is_available === false || stock <= 0 ? 'Out of Stock' : computeProductStatus(stock, minStock)
      const sku = p.sku || `CF-${extId.replace(/-/g, '').slice(0, 6).toUpperCase()}`
      const image = await mirrorOrgImageToStorage(p.image_url || '', 'products', 'clay')

      count += await upsertProduct(centralClient, orgRow, {
        externalSource: 'clay',
        externalId: extId,
        sku,
        name: p.product_name,
        category,
        description: p.description || '',
        retail: Number(p.price || 0),
        cost: 0,
        stock,
        minStock,
        status,
        image,
      }, changedTables)
    }
    count += await reconcileDeletedExternalRows(centralClient, 'products', orgRow, 'clay', seen, changedTables, true, pullStartedAt)
  }

  if (has.has('raw_materials')) {
    const { rows: mats } = await orgClient.query('SELECT * FROM public.raw_materials ORDER BY created_at ASC')
    const seen = new Set()
    for (const m of mats) {
      const extId = String(m.material_id)
      seen.add(extId)
      const stock = Math.round(Number(m.quantity_available || 0))
      const reorder = Math.round(Number(m.minimum_stock_level || 5))
      count += await upsertInventoryOrMaterial(centralClient, 'raw_materials', orgRow, {
        externalSource: 'clay',
        externalId: extId,
        sku: `CLAY-MAT-${extId.replace(/-/g, '').slice(0, 6).toUpperCase()}`,
        name: m.material_name,
        category: m.material_category || 'Clay',
        stock,
        reorder,
        unit: m.unit_of_measure || 'pcs',
        supplier: m.supplier_name || '',
        status: computeInventoryStatus(stock, reorder),
        audited: m.updated_at ? new Date(m.updated_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : formatShortDate(),
        image: '',
      }, changedTables)
    }
    count += await reconcileDeletedExternalRows(centralClient, 'raw_materials', orgRow, 'clay', seen, changedTables, true, pullStartedAt)
  }

  const { rows: authUsers } = await orgClient.query('SELECT id, email, raw_user_meta_data, last_sign_in_at FROM auth.users').catch(() => ({ rows: [] }))
  const authByEmail = new Map(authUsers.filter(a => a.email).map(a => [String(a.email).trim().toLowerCase(), a]))
  const authById = new Map(authUsers.map(a => [String(a.id), a]))

  const seenCust = new Set()
  const seenStaff = new Set()
  if (has.has('profiles')) {
    const { rows: profiles } = await orgClient.query('SELECT * FROM public.profiles ORDER BY created_at ASC')
    for (const pr of profiles) {
      const email = String(pr.email || '').trim().toLowerCase()
      if (!email) continue
      const extId = String(pr.id)
      const au = authByEmail.get(email) || authById.get(extId)
      const meta = au?.raw_user_meta_data || {}
      const phone = pr.phone_number || meta.mobile || meta.phone || ''
      const roleLower = String(pr.role || 'customer').trim().toLowerCase()

      if (roleLower === 'customer') {
        seenCust.add(extId)
        count += await upsertCustomer(centralClient, orgRow, {
          externalSource: 'clay',
          externalId: extId,
          name: pr.full_name || meta.full_name || email,
          email,
          phone,
        }, changedTables)
      } else {
        seenStaff.add(extId)
        const photo = await mirrorOrgImageToStorage(meta.avatar_url || meta.picture || '', 'staff-avatars', 'clay')
        const staffStatus = String(pr.account_status || 'active').trim().toLowerCase() === 'inactive' ? 'Inactive' : 'Active'
        count += await upsertOrgStaff(centralClient, orgRow, {
          externalSource: 'clay',
          externalId: extId,
          name: pr.full_name || meta.full_name || email,
          email,
          phone,
          role: normalizeStaffRole(pr.role),
          status: staffStatus,
          hired: pr.created_at ? new Date(pr.created_at).toISOString().slice(0, 10) : undefined,
          photo,
          lastLogin: au?.last_sign_in_at || null,
        }, changedTables)
      }
    }
  }

  if (has.has('customers')) {
    const { rows: clayCustRows } = await orgClient.query('SELECT * FROM public.customers')
    for (const cc of clayCustRows) {
      const extId = String(cc.customer_id)
      if (seenCust.has(extId)) continue
      const au = authById.get(extId)
      const meta = au?.raw_user_meta_data || {}
      const email = String(au?.email || meta.email || '').trim().toLowerCase()
      const name = meta.full_name || meta.name || email || `Customer ${extId.slice(0, 6)}`
      const phone = meta.mobile || meta.phone || ''
      seenCust.add(extId)
      count += await upsertCustomer(centralClient, orgRow, {
        externalSource: 'clay',
        externalId: extId,
        name,
        email,
        phone,
      }, changedTables)
    }
  }

  if (has.has('profiles') || has.has('customers')) {
    count += await reconcileMultiOrgExternalRows(centralClient, 'customers', orgRow, 'clay', seenCust, changedTables, pullStartedAt)
    count += await reconcileMultiOrgExternalRows(centralClient, 'staff', orgRow, 'clay', seenStaff, changedTables, pullStartedAt)
  }

  if (has.has('orders')) {
    const { rows: orders } = await orgClient.query('SELECT * FROM public.orders ORDER BY created_at ASC')
    const { rows: orderItems } = has.has('order_items') ? await orgClient.query('SELECT * FROM public.order_items ORDER BY created_at ASC') : { rows: [] }
    const seenTx = new Set()
    for (const ord of orders) {
      const extId = String(ord.order_id)
      seenTx.add(extId)
      const items = orderItems.filter(i => String(i.order_id) === extId)
      const rawStatus = String(ord.status || '').trim().toLowerCase()
      const payStatus = String(ord.payment_status || '').trim().toLowerCase()
      const status = (['cancelled', 'canceled', 'failed', 'refunded'].includes(rawStatus) || ['failed', 'refunded'].includes(payStatus))
        ? 'Failed'
        : (['delivered', 'completed', 'paid', 'success', 'shipped'].includes(rawStatus) || ['paid', 'verified'].includes(payStatus))
          ? 'Success'
          : 'Pending'
      const qty = items.reduce((s, i) => s + Number(i.quantity || 1), 0) || 1
      const summary = items.length > 1 ? `${items[0].product_name} (+${items.length - 1} more)` : (items[0]?.product_name || 'Order Items')
      const amount = Number(ord.total_amount || 0)
      const subtotal = Number(ord.subtotal || amount)
      const taxAmount = Math.max(0, Math.round((amount - subtotal) * 100) / 100)
      const txDate = ord.created_at ? new Date(ord.created_at).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10)

      count += await upsertTransaction(centralClient, orgRow, {
        externalSource: 'clay',
        externalId: extId,
        invoiceNo: ord.order_number,
        customerExtId: ord.user_id ? String(ord.user_id) : null,
        customerEmail: ord.customer_email || '',
        customerName: ord.customer_name || 'Customer',
        productSummary: summary,
        txDate,
        itemsCount: qty,
        subtotal,
        taxAmount,
        amount,
        paymentMethod: ord.payment_method || 'Cash',
        status,
        items: items.map(i => ({
          productName: i.product_name,
          qty: Number(i.quantity || 1),
          unitPrice: Number(i.unit_price || 0),
          lineTotal: Math.round(Number(i.quantity || 1) * Number(i.unit_price || 0) * 100) / 100,
        })),
      }, changedTables)
    }
    count += await reconcileDeletedExternalRows(centralClient, 'transactions', orgRow, 'clay', seenTx, changedTables, true, pullStartedAt)
  }

  count += await recalcCustomerStats(centralClient, orgRow, changedTables)
  return count
}

async function syncOrgByDbKey(dbKey, triggerType = 'interval') {
  const cfg = getAllOrgConfigs().find(c => c.dbKey === dbKey)
  if (!cfg || !cfg.dbUrl || !process.env.SUPABASE_DB_URL) return { org: cfg?.orgName || dbKey, recordsSynced: 0 }

  if (activeOrgSyncs.has(dbKey)) return activeOrgSyncs.get(dbKey)

  const work = (async () => {
    const centralPool = getPgPool(process.env.SUPABASE_DB_URL)
    const orgPool = getPgPool(cfg.dbUrl)
    const changedTables = new Set()
    let orgRow = null
    let recordsSynced = 0

    try {
      orgRow = await getCentralOrgRow(centralPool, cfg.dbKey, cfg.orgName)
      if (!orgRow) return { org: cfg.orgName, recordsSynced: 0 }
      const { rows: tsRows } = await centralPool.query('SELECT NOW() AS ts')
      const pullStartedAt = tsRows[0]?.ts || null

      if (cfg.dbKey === 'bead') recordsSynced = await pullBeadOrg(centralPool, orgPool, orgRow, cfg, changedTables, pullStartedAt)
      else if (cfg.dbKey === 'crochet') recordsSynced = await pullCrochetOrg(centralPool, orgPool, orgRow, cfg, changedTables, pullStartedAt)
      else if (cfg.dbKey === 'clay') recordsSynced = await pullClayOrg(centralPool, orgPool, orgRow, cfg, changedTables, pullStartedAt)

      for (const tbl of changedTables) {
        broadcastChange(tbl, 'SYNC', { orgId: orgRow.id, updatedBy: `${orgRow.name} Sync` })
      }

      await writeSyncLog({
        orgId: orgRow.id,
        orgName: orgRow.name,
        triggerType,
        direction: 'pull',
        status: 'success',
        recordsSynced,
        details: { tablesChanged: [...changedTables] },
      })

      if (recordsSynced > 0) {
        console.log(`[sync ${orgRow.name}] (${triggerType}) synced ${recordsSynced} changes -> tables: ${[...changedTables].join(', ')}`)
      }
      return { org: orgRow.name, orgId: orgRow.id, recordsSynced, tablesChanged: [...changedTables] }
    } catch (err) {
      console.warn(`[sync ${cfg.orgName}] (${triggerType}) error:`, err.message)
      await writeSyncLog({
        orgId: orgRow?.id || null,
        orgName: orgRow?.name || cfg.orgName,
        triggerType,
        direction: 'pull',
        status: 'failed',
        recordsSynced,
        errorMessage: err.message,
      })
      return { org: cfg.orgName, error: err.message, recordsSynced }
    }
  })()

  activeOrgSyncs.set(dbKey, work)
  try {
    return await work
  } finally {
    activeOrgSyncs.delete(dbKey)
  }
}

export async function syncAllOrganizations({ triggerType = 'interval', targetDbKey = null } = {}) {
  const configs = getAllOrgConfigs().filter(c => c.dbUrl && (!targetDbKey || c.dbKey === targetDbKey))
  return Promise.all(configs.map(cfg => syncOrgByDbKey(cfg.dbKey, triggerType)))
}

export function scheduleOrgPull(dbKey, triggerType = 'realtime') {
  clearTimeout(realtimeDebounce.get(dbKey))
  realtimeDebounce.set(dbKey, setTimeout(() => {
    syncOrgByDbKey(dbKey, triggerType)
  }, 150))
}

export function startBackgroundOrgSyncJob() {
  if (syncTimer) return
  syncTimer = setInterval(() => {
    syncAllOrganizations({ triggerType: 'interval' })
  }, SYNC_INTERVAL_MS)
  console.log(`[sync] ${SYNC_INTERVAL_MS / 1000}s background multi-DB org sync job started`)
}

export function stopBackgroundOrgSyncJob() {
  if (syncTimer) {
    clearInterval(syncTimer)
    syncTimer = null
  }
  for (const t of realtimeDebounce.values()) {
    clearTimeout(t)
  }
  realtimeDebounce.clear()
}

// Shared category write-back helper for orgs using public.product_categories (bead/crochet)
async function pushCategoryToOrgTable(sb, orgClient, orgRow, dbKey, action, target, extId) {
  const cleanName = String(target.name || '').trim()
  if (!cleanName) return
  if (action === 'DELETE') {
    markRecentPush(orgRow.id, 'product_categories', cleanName.toLowerCase())
    if (extId) markRecentPush(orgRow.id, 'product_categories', extId)
    const rawId = extId?.startsWith('cat-') ? extId.slice(4) : null
    if (rawId) {
      await orgClient.query('DELETE FROM public.product_categories WHERE id::text = $1 OR lower(name) = lower($2)', [rawId, cleanName])
    } else {
      await orgClient.query('DELETE FROM public.product_categories WHERE lower(name) = lower($1)', [cleanName])
    }
    return
  }
  if (action === 'INSERT') {
    markRecentPush(orgRow.id, 'product_categories', cleanName.toLowerCase())
    const { rows: catCols } = await orgClient.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'product_categories' AND column_name = 'org_name'"
    )
    const hasOrgName = catCols.length > 0
    const { rows: existing } = await orgClient.query('SELECT id FROM public.product_categories WHERE lower(name) = lower($1) LIMIT 1', [cleanName])
    let catId = existing[0]?.id || null
    if (!catId) {
      const { rows: ins } = hasOrgName
        ? await orgClient.query('INSERT INTO public.product_categories (org_name, name) VALUES ($1, $2) RETURNING id', [orgRow.name, cleanName])
        : await orgClient.query('INSERT INTO public.product_categories (name) VALUES ($1) RETURNING id', [cleanName])
      catId = ins[0]?.id || null
    }
    if (catId) {
      markRecentPush(orgRow.id, 'product_categories', `cat-${catId}`)
      await sb.from('product_categories').update({ external_source: dbKey, external_id: `cat-${catId}` }).eq('id', target.id)
    }
  }
}

// Multi-org customer write-back helper (supports customers linked to 1, 2, or all 3 org DBs)
async function pushCustomerToOrgDbs(sb, action, row, oldRow) {
  const target = row || oldRow
  if (!target) return null

  const { data: orgRows } = await sb.from('organizations').select('*')
  const orgById = new Map((orgRows || []).map(o => [String(o.id), o]))
  const orgByName = new Map((orgRows || []).map(o => [o.name.toLowerCase(), o]))
  const orgByDbKey = new Map((orgRows || []).map(o => [o.db_key, o]))

  const refs = (target.external_refs && typeof target.external_refs === 'object') ? { ...target.external_refs } : {}
  if (target.external_source && target.external_id && !refs[target.external_source]) {
    refs[target.external_source] = target.external_id
  }

  const targetOrgs = new Map()
  for (const dbKey of Object.keys(refs)) {
    const o = orgByDbKey.get(dbKey)
    if (o) targetOrgs.set(o.db_key, o)
  }
  for (const oid of (Array.isArray(target.org_ids) ? target.org_ids : [])) {
    const o = orgById.get(String(oid))
    if (o) targetOrgs.set(o.db_key, o)
  }
  if (target.org_id) {
    const o = orgById.get(String(target.org_id))
    if (o) targetOrgs.set(o.db_key, o)
  }
  for (const oname of (Array.isArray(target.orgs) ? target.orgs : [])) {
    const o = orgByName.get(String(oname).toLowerCase())
    if (o) targetOrgs.set(o.db_key, o)
  }

  if (targetOrgs.size === 0) return null
  const cfgsByKey = new Map(getAllOrgConfigs().map(c => [c.dbKey, c]))
  let anySuccess = false

  for (const [dbKey, orgRow] of targetOrgs.entries()) {
    if (orgRow.name.startsWith('Verify Org')) continue
    const cfg = cfgsByKey.get(dbKey)
    if (!cfg?.dbUrl) continue

    const orgClient = getPgPool(cfg.dbUrl)
    try {
      const { rows: tbls } = await orgClient.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'")
      const has = new Set(tbls.map(t => t.table_name))
      const custExtId = refs[dbKey] ? String(refs[dbKey]) : null

      if (dbKey === 'bead' && has.has('users') && custExtId?.startsWith('user-')) {
        const userId = custExtId.slice(5)
        markRecentPush(orgRow.id, 'customers', custExtId)
        if (action === 'DELETE') {
          await orgClient.query('DELETE FROM public.users WHERE id::text = $1', [userId])
        } else {
          await orgClient.query(
            'UPDATE public.users SET name = $1, email = COALESCE(NULLIF($2, \'\'), email), phone = $3 WHERE id::text = $4',
            [row.name, row.email || '', row.phone || '', userId]
          )
        }
        anySuccess = true
      } else if (dbKey === 'clay' && has.has('profiles') && custExtId) {
        markRecentPush(orgRow.id, 'customers', custExtId)
        if (action === 'DELETE') {
          await orgClient.query('DELETE FROM public.profiles WHERE id = $1::uuid', [custExtId])
        } else {
          await orgClient.query(
            'UPDATE public.profiles SET full_name = $1, email = COALESCE(NULLIF($2, \'\'), email), phone_number = $3 WHERE id = $4::uuid',
            [row.name, row.email || '', row.phone || '', custExtId]
          )
        }
        anySuccess = true
      } else if (dbKey === 'crochet' && has.has('customer_management')) {
        const cmId = custExtId?.startsWith('cm-') ? custExtId.slice(3) : null
        if (action === 'DELETE' && cmId) {
          markRecentPush(orgRow.id, 'customers', custExtId)
          await orgClient.query('DELETE FROM public.customer_management WHERE customer_id::text = $1', [cmId])
          anySuccess = true
        } else if (cmId) {
          markRecentPush(orgRow.id, 'customers', custExtId)
          await orgClient.query(
            'UPDATE public.customer_management SET customer_name = $1, customer_email = COALESCE(NULLIF($2, \'\'), customer_email), customer_number = $3 WHERE customer_id::text = $4',
            [row.name, row.email || '', row.phone || '', cmId]
          )
          anySuccess = true
        } else if (action === 'INSERT') {
          const emailVal = String(row.email || '').trim()
          const { rows: existingCm } = emailVal
            ? await orgClient.query('SELECT customer_id FROM public.customer_management WHERE lower(customer_email) = lower($1) LIMIT 1', [emailVal])
            : { rows: [] }
          let newCmId = existingCm[0]?.customer_id || null
          if (!newCmId) {
            const { rows: ins } = await orgClient.query(
              `INSERT INTO public.customer_management
                (customer_name, customer_address, customer_number, customer_email, customer_password, total_orders, total_spent, last_order, order_details)
               VALUES ($1, '', $2, $3, '', $4, $5, NOW(), '')
               RETURNING customer_id`,
              [row.name, row.phone || '', emailVal, Number(row.orders || 0), Math.round(Number(row.total || 0))]
            )
            newCmId = ins[0]?.customer_id || null
          }
          if (newCmId != null) {
            const newExtId = `cm-${newCmId}`
            markRecentPush(orgRow.id, 'customers', newExtId)
            const nextRefs = { ...refs, crochet: newExtId }
            await sb.from('customers').update({
              external_source: target.external_source || 'crochet',
              external_id: target.external_id || newExtId,
              external_refs: nextRefs,
            }).eq('id', row.id)
          }
          anySuccess = true
        }
      }

      await writeSyncLog({
        orgId: orgRow.id,
        orgName: orgRow.name,
        triggerType: 'writeback',
        direction: 'push',
        status: 'success',
        recordsSynced: 1,
        details: { table: 'customers', action, recordId: target.id },
      })
    } catch (err) {
      console.warn(`[writeback ${orgRow.name} customers]`, err.message)
      await writeSyncLog({
        orgId: orgRow.id,
        orgName: orgRow.name,
        triggerType: 'writeback',
        direction: 'push',
        status: 'failed',
        recordsSynced: 0,
        details: { table: 'customers', action, recordId: target.id },
        errorMessage: err.message,
      })
    }
  }

  return anySuccess
}

// Two-way write-back: push Super Admin edits to the matching org Supabase DB
export async function pushChangeToOrgDb({ tableName, action, row, oldRow = null }) {
  const target = row || oldRow
  if (!target) return null
  const sb = getSupabase()
  if (!sb) return null

  const targetName = String(target.name || '')
  const targetEmail = String(target.email || '')
  if (
    targetName.startsWith('Verify ') ||
    targetName.startsWith('Sync ') ||
    targetEmail.endsWith('@test.local')
  ) {
    return null
  }

  if (tableName === 'customers') {
    return pushCustomerToOrgDbs(sb, action, row, oldRow)
  }

  let orgRow = null
  if (target.external_source && ['bead', 'crochet', 'clay'].includes(target.external_source)) {
    const { data } = await sb.from('organizations').select('*').eq('db_key', target.external_source).maybeSingle()
    orgRow = data
  }
  if (!orgRow && target.org_id) {
    const { data } = await sb.from('organizations').select('*').eq('id', target.org_id).maybeSingle()
    orgRow = data
  } else if (!orgRow && target.org_name) {
    const { data } = await sb.from('organizations').select('*').ilike('name', target.org_name).maybeSingle()
    orgRow = data
  } else if (!orgRow && Array.isArray(target.org_ids) && target.org_ids.length > 0) {
    const { data } = await sb.from('organizations').select('*').eq('id', target.org_ids[0]).maybeSingle()
    orgRow = data
  }
  if (!orgRow || orgRow.name.startsWith('Verify Org')) return null
  if (String(target.sku || '').startsWith('V') && (String(target.name || '').startsWith('Verify '))) return null

  const dbKey = orgRow.db_key || 'bead'
  const cfg = getAllOrgConfigs().find(c => c.dbKey === dbKey)
  if (!cfg?.dbUrl) return null

  const orgClient = getPgPool(cfg.dbUrl)
  try {
    const { rows: tbls } = await orgClient.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'")
    const has = new Set(tbls.map(t => t.table_name))
    let extId = target.external_id || null

    if (dbKey === 'clay') {
      if (tableName === 'products' && has.has('products')) {
        if (action === 'DELETE' && extId) {
          await orgClient.query('DELETE FROM public.products WHERE product_id = $1::uuid', [extId])
        } else {
          const { rows: catRow } = await orgClient.query('SELECT category_id FROM public.categories WHERE lower(category_name) = lower($1) LIMIT 1', [row.category || 'General'])
          if (extId) {
            await orgClient.query(
              `UPDATE public.products SET product_name = $1, description = $2, price = $3, sku = $4, stock_quantity = $5, low_stock_threshold = $6, is_available = $7, image_url = $8, category_id = COALESCE($9, category_id), updated_at = NOW() WHERE product_id = $10::uuid`,
              [row.name, row.description || '', Number(row.retail || 0), row.sku, Number(row.stock || 0), Number(row.min_stock || 5), Number(row.stock || 0) > 0, row.image || '', catRow[0]?.category_id || null, extId]
            )
          } else if (action === 'INSERT') {
            const { rows: ins } = await orgClient.query(
              `INSERT INTO public.products (category_id, product_name, description, price, sku, stock_quantity, low_stock_threshold, is_available, image_url)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING product_id`,
              [catRow[0]?.category_id || null, row.name, row.description || '', Number(row.retail || 0), row.sku, Number(row.stock || 0), Number(row.min_stock || 5), Number(row.stock || 0) > 0, row.image || '']
            )
            extId = ins[0]?.product_id
            if (extId) {
              markRecentPush(orgRow.id, 'products', extId)
              await sb.from('products').update({ external_source: 'clay', external_id: extId }).eq('id', row.id)
            }
          }
        }
      } else if (tableName === 'raw_materials' && has.has('raw_materials')) {
        if (action === 'DELETE' && extId) {
          await orgClient.query('DELETE FROM public.raw_materials WHERE material_id = $1::uuid', [extId])
        } else if (extId) {
          await orgClient.query(
            `UPDATE public.raw_materials SET material_name = $1, material_category = $2, quantity_available = $3, unit_of_measure = $4, minimum_stock_level = $5, supplier_name = $6, updated_at = NOW() WHERE material_id = $7::uuid`,
            [row.name, row.category || 'Clay', Number(row.stock || 0), row.unit || 'pcs', Number(row.reorder || 5), row.supplier || null, extId]
          )
        } else if (action === 'INSERT') {
          const { rows: ins } = await orgClient.query(
            `INSERT INTO public.raw_materials (material_name, material_category, quantity_available, unit_of_measure, minimum_stock_level, supplier_name)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING material_id`,
            [row.name, row.category || 'Clay', Number(row.stock || 0), row.unit || 'pcs', Number(row.reorder || 5), row.supplier || null]
          )
          extId = ins[0]?.material_id
          if (extId) await sb.from('raw_materials').update({ external_source: 'clay', external_id: extId }).eq('id', row.id)
        }
      } else if (tableName === 'product_categories' && has.has('categories')) {
        const cleanName = String(target.name || '').trim()
        if (cleanName) markRecentPush(orgRow.id, 'product_categories', cleanName.toLowerCase())
        if (action === 'DELETE') {
          if (extId) {
            markRecentPush(orgRow.id, 'product_categories', extId)
            await orgClient.query('DELETE FROM public.categories WHERE category_id = $1::uuid', [extId])
          } else if (cleanName) {
            await orgClient.query('DELETE FROM public.categories WHERE lower(category_name) = lower($1)', [cleanName])
          }
        } else if (action === 'INSERT' && cleanName) {
          const { rows: existingCat } = await orgClient.query(
            'SELECT category_id FROM public.categories WHERE lower(category_name) = lower($1) LIMIT 1',
            [cleanName]
          )
          let cid = existingCat[0]?.category_id || null
          if (cid) {
            await orgClient.query('UPDATE public.categories SET is_active = true WHERE category_id = $1::uuid', [cid])
          } else {
            const { rows: ins } = await orgClient.query(
              'INSERT INTO public.categories (category_name, is_active) VALUES ($1, true) RETURNING category_id',
              [cleanName]
            )
            cid = ins[0]?.category_id || null
          }
          if (cid) {
            markRecentPush(orgRow.id, 'product_categories', String(cid))
            await sb.from('product_categories').update({ external_source: 'clay', external_id: String(cid) }).eq('id', target.id)
          }
        }
      } else if (tableName === 'transactions' && has.has('orders') && extId) {
        if (action === 'DELETE') {
          await orgClient.query('DELETE FROM public.orders WHERE order_id = $1::uuid', [extId])
        } else {
          const clayStatus = row.status === 'Success' ? 'Completed' : row.status === 'Failed' ? 'Cancelled' : 'Pending'
          await orgClient.query('UPDATE public.orders SET status = $1, updated_at = NOW() WHERE order_id = $2::uuid', [clayStatus, extId])
        }
      } else if (tableName === 'staff' && has.has('profiles') && extId) {
        markRecentPush(orgRow.id, 'staff', extId)
        if (action === 'DELETE') {
          await orgClient.query('DELETE FROM public.profiles WHERE id = $1::uuid', [extId])
        } else if (action === 'UPDATE') {
          const mappedRole = ['Super Admin', 'Manager'].includes(row.role) ? 'admin' : String(row.role || 'staff').toLowerCase()
          await orgClient.query(
            'UPDATE public.profiles SET full_name = $1, email = $2, phone_number = $3, role = $4 WHERE id = $5::uuid',
            [row.name, row.email || '', row.phone || '', mappedRole, extId]
          )
        }
      }
    } else if (dbKey === 'bead') {
      if (tableName === 'products' && has.has('products')) {
        if (action === 'DELETE' && extId) {
          await orgClient.query('DELETE FROM public.products WHERE id = $1', [extId])
        } else if (extId) {
          await orgClient.query(
            `UPDATE public.products SET sku = $1, name = $2, category = $3, description = $4, price = $5, retail = $5, cost = $6, stock = $7, reorder_level = $8, min_stock = $8, status = $9, image = $10, updated_at = NOW() WHERE id = $11`,
            [row.sku, row.name, row.category, row.description || '', Number(row.retail || 0), Number(row.cost || 0), Number(row.stock || 0), Number(row.min_stock || 10), row.status, row.image || '', extId]
          )
        } else if (action === 'INSERT') {
          const { rows: ins } = await orgClient.query(
            `INSERT INTO public.products (sku, org_name, name, category, description, price, retail, cost, stock, reorder_level, min_stock, status, image)
             VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $9, $10, $11) RETURNING id`,
            [row.sku, orgRow.name, row.name, row.category, row.description || '', Number(row.retail || 0), Number(row.cost || 0), Number(row.stock || 0), Number(row.min_stock || 10), row.status, row.image || '']
          )
          extId = ins[0]?.id ? String(ins[0].id) : null
          if (extId) {
            markRecentPush(orgRow.id, 'products', extId)
            await sb.from('products').update({ external_source: 'bead', external_id: extId }).eq('id', row.id)
          }
        }
      } else if ((tableName === 'inventory_items' || tableName === 'raw_materials') && (has.has(tableName) || (tableName === 'raw_materials' && has.has('materials')))) {
        const orgTable = tableName === 'raw_materials' && !has.has('raw_materials') && has.has('materials') ? 'materials' : tableName
        if (action === 'DELETE' && extId) {
          await orgClient.query(`DELETE FROM public.${orgTable} WHERE id = $1::uuid`, [extId])
        } else if (action === 'INSERT') {
          await orgClient.query(
            `INSERT INTO public.${orgTable} (id, sku, org_name, name, category, stock, reorder, unit, status, audited, image)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (sku) DO UPDATE SET stock = EXCLUDED.stock, name = EXCLUDED.name`,
            [row.id, row.sku, orgRow.name, row.name, row.category, row.stock, row.reorder, row.unit, row.status, row.audited || '', row.image || '']
          )
          await sb.from(tableName).update({ external_source: 'bead', external_id: String(row.id) }).eq('id', row.id)
        } else if (extId) {
          await orgClient.query(`UPDATE public.${orgTable} SET name = $1, category = $2, stock = $3, reorder = $4, status = $5, image = $6 WHERE id = $7::uuid`, [row.name, row.category, row.stock, row.reorder, row.status, row.image || '', extId])
        }
      } else if (tableName === 'product_categories' && has.has('product_categories')) {
        await pushCategoryToOrgTable(sb, orgClient, orgRow, 'bead', action, target, extId)
      } else if (tableName === 'transactions' && has.has('orders') && extId?.startsWith('order-')) {
        const orderId = extId.slice(6)
        if (action === 'DELETE') {
          await orgClient.query('DELETE FROM public.orders WHERE id = $1', [orderId])
        } else {
          const orderStatus = row.status === 'Success' ? 'completed' : row.status === 'Failed' ? 'cancelled' : 'pending'
          await orgClient.query('UPDATE public.orders SET order_status = $1, updated_at = NOW() WHERE id = $2', [orderStatus, orderId])
        }
      } else if (tableName === 'staff' && has.has('users') && extId?.startsWith('user-')) {
        const userId = extId.slice(5)
        markRecentPush(orgRow.id, 'staff', extId)
        if (action === 'DELETE') {
          await orgClient.query('DELETE FROM public.users WHERE id::text = $1', [userId])
        } else if (action === 'UPDATE') {
          const mappedRole = ['Super Admin', 'Manager'].includes(row.role) ? 'admin' : String(row.role || 'staff').toLowerCase()
          await orgClient.query(
            'UPDATE public.users SET name = $1, email = $2, phone = $3, role = $4, status = $5, avatar = $6 WHERE id::text = $7',
            [row.name, row.email || '', row.phone || '', mappedRole, row.status || 'Active', row.photo || '', userId]
          )
        }
      }
    } else if (dbKey === 'crochet') {
      if (tableName === 'products' && has.has('product_management') && extId?.startsWith('pm-')) {
        const pmId = extId.slice(3)
        if (action === 'DELETE') {
          await orgClient.query('DELETE FROM public.product_management WHERE product_id = $1', [pmId])
        } else {
          await orgClient.query(
            `UPDATE public.product_management SET product_name = $1, product_category = $2, product_description = $3, product_price = $4, lowstock_thereshold = $5, product_image = $6 WHERE product_id = $7`,
            [row.name, row.category, row.description || '', Number(row.retail || 0), Number(row.min_stock || 10), row.image || '', pmId]
          )
        }
      } else if (tableName === 'products' && has.has('products')) {
        if (action === 'DELETE' && extId?.startsWith('prod-')) {
          await orgClient.query('DELETE FROM public.products WHERE id = $1::uuid', [extId.slice(5)])
        } else if (action === 'INSERT') {
          await orgClient.query(
            `INSERT INTO public.products (id, sku, org_name, name, category, description, retail, cost, stock, min_stock, status, image)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT (sku) DO UPDATE SET name = EXCLUDED.name, retail = EXCLUDED.retail, stock = EXCLUDED.stock`,
            [row.id, row.sku, orgRow.name, row.name, row.category, row.description || '', row.retail, row.cost, row.stock, row.min_stock, row.status, row.image || '']
          )
          markRecentPush(orgRow.id, 'products', `prod-${row.id}`)
          await sb.from('products').update({ external_source: 'crochet', external_id: `prod-${row.id}` }).eq('id', row.id)
        } else if (extId?.startsWith('prod-')) {
          await orgClient.query(
            `UPDATE public.products SET name = $1, category = $2, description = $3, retail = $4, cost = $5, stock = $6, min_stock = $7, status = $8, image = $9 WHERE id = $10::uuid`,
            [row.name, row.category, row.description || '', row.retail, row.cost, row.stock, row.min_stock, row.status, row.image || '', extId.slice(5)]
          )
        }
      } else if ((tableName === 'inventory_items' || tableName === 'raw_materials') && (has.has(tableName) || (tableName === 'raw_materials' && has.has('materials')))) {
        const orgTable = tableName === 'raw_materials' && !has.has('raw_materials') && has.has('materials') ? 'materials' : tableName
        if (orgTable === 'raw_materials') {
          const { rows: rmCols } = await orgClient.query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'raw_materials'")
          const isCrochetRm = rmCols.some(c => c.column_name === 'material_name')
          if (isCrochetRm) {
            const colSet = new Set(rmCols.map(c => c.column_name))
            const hasUnit = colSet.has('material_unit')
            const hasQty = colSet.has('variation_quantity')
            const rawRmId = extId?.startsWith('rm-') ? extId.slice(3) : extId
            if (action === 'DELETE' && rawRmId) {
              markRecentPush(orgRow.id, 'raw_materials', extId)
              await orgClient.query('DELETE FROM public.raw_materials WHERE id::text = $1', [rawRmId])
            } else if (action === 'INSERT') {
              const cols = ['"material_SKU"', 'material_name', 'material_category', '"re-order_level"', 'status', 'material_image']
              const vals = [row.sku, row.name, row.category || 'Yarn', Number(row.reorder ?? 10), row.status || 'Sufficient', row.image || '']
              if (hasUnit) { cols.push('material_unit'); vals.push(row.unit || 'packs') }
              if (hasQty) { cols.push('variation_quantity'); vals.push(String(Number(row.stock ?? 0))) }
              const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ')
              const { rows: ins } = await orgClient.query(
                `INSERT INTO public.raw_materials (${cols.join(', ')}) VALUES (${placeholders}) RETURNING id`,
                vals
              )
              const insId = ins[0]?.id
              if (insId != null) {
                markRecentPush(orgRow.id, 'raw_materials', `rm-${insId}`)
                await sb.from('raw_materials').update({ external_source: 'crochet', external_id: `rm-${insId}` }).eq('id', row.id)
              }
            } else if (rawRmId) {
              markRecentPush(orgRow.id, 'raw_materials', extId)
              const sets = ['"material_SKU" = $1', 'material_name = $2', 'material_category = $3', '"re-order_level" = $4', 'status = $5', 'material_image = $6']
              const vals = [row.sku, row.name, row.category || 'Yarn', Number(row.reorder ?? 10), row.status || 'Sufficient', row.image || '']
              if (hasUnit) { sets.push(`material_unit = $${vals.length + 1}`); vals.push(row.unit || 'packs') }
              if (hasQty) { sets.push(`variation_quantity = $${vals.length + 1}`); vals.push(String(Number(row.stock ?? 0))) }
              vals.push(rawRmId)
              await orgClient.query(
                `UPDATE public.raw_materials SET ${sets.join(', ')} WHERE id::text = $${vals.length}`,
                vals
              )
            }
          } else {
            if (action === 'DELETE' && extId) {
              await orgClient.query('DELETE FROM public.raw_materials WHERE id = $1::uuid', [extId])
            } else if (action === 'INSERT') {
              await orgClient.query(
                `INSERT INTO public.raw_materials (id, sku, org_name, name, category, stock, reorder, unit, status, audited, image)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (sku) DO UPDATE SET stock = EXCLUDED.stock, name = EXCLUDED.name`,
                [row.id, row.sku, orgRow.name, row.name, row.category, row.stock, row.reorder, row.unit, row.status, row.audited || '', row.image || '']
              )
              await sb.from('raw_materials').update({ external_source: 'crochet', external_id: String(row.id) }).eq('id', row.id)
            } else if (extId) {
              await orgClient.query('UPDATE public.raw_materials SET name = $1, category = $2, stock = $3, reorder = $4, status = $5, image = $6 WHERE id = $7::uuid', [row.name, row.category, row.stock, row.reorder, row.status, row.image || '', extId])
            }
          }
        } else {
          if (action === 'DELETE' && extId) {
            await orgClient.query(`DELETE FROM public.${orgTable} WHERE id = $1::uuid`, [extId])
          } else if (action === 'INSERT') {
            await orgClient.query(
              `INSERT INTO public.${orgTable} (id, sku, org_name, name, category, stock, reorder, unit, status, audited, image)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (sku) DO UPDATE SET stock = EXCLUDED.stock, name = EXCLUDED.name`,
              [row.id, row.sku, orgRow.name, row.name, row.category, row.stock, row.reorder, row.unit, row.status, row.audited || '', row.image || '']
            )
            await sb.from(tableName).update({ external_source: 'crochet', external_id: String(row.id) }).eq('id', row.id)
          } else if (extId) {
            await orgClient.query(`UPDATE public.${orgTable} SET name = $1, category = $2, stock = $3, reorder = $4, status = $5, image = $6 WHERE id = $7::uuid`, [row.name, row.category, row.stock, row.reorder, row.status, row.image || '', extId])
          }
        }
      } else if (tableName === 'product_categories' && has.has('product_categories')) {
        await pushCategoryToOrgTable(sb, orgClient, orgRow, 'crochet', action, target, extId)
      } else if (tableName === 'transactions' && has.has('transactions') && extId?.startsWith('txn-')) {
        const txnId = extId.slice(4)
        if (action === 'DELETE') {
          await orgClient.query('DELETE FROM public.transactions WHERE transaction_id::text = $1', [txnId])
        } else {
          const orderStatus = row.status === 'Success' ? 'Completed' : row.status === 'Failed' ? 'Cancelled' : 'Pending'
          await orgClient.query('UPDATE public.transactions SET order_status = $1 WHERE transaction_id::text = $2', [orderStatus, txnId])
        }
      } else if (tableName === 'staff' && has.has('staff_management') && extId?.startsWith('sm-')) {
        const smId = extId.slice(3)
        markRecentPush(orgRow.id, 'staff', extId)
        if (action === 'DELETE') {
          await orgClient.query('DELETE FROM public.staff_management WHERE staff_id::text = $1', [smId])
        } else if (action === 'UPDATE') {
          await orgClient.query(
            'UPDATE public.staff_management SET full_name = $1, email = $2, contact_number = $3, position = $4 WHERE staff_id::text = $5',
            [row.name, row.email || '', row.phone || '', row.role || 'Staff', smId]
          )
        }
      }
    }

    await writeSyncLog({
      orgId: orgRow.id,
      orgName: orgRow.name,
      triggerType: 'writeback',
      direction: 'push',
      status: 'success',
      recordsSynced: 1,
      details: { table: tableName, action, recordId: target.id },
    })
    return true
  } catch (err) {
    console.warn(`[writeback ${orgRow.name} ${tableName}]`, err.message)
    await writeSyncLog({
      orgId: orgRow.id,
      orgName: orgRow.name,
      triggerType: 'writeback',
      direction: 'push',
      status: 'failed',
      recordsSynced: 0,
      details: { table: tableName, action, recordId: target.id },
      errorMessage: err.message,
    })
    return false
  }
}

function resolveOrgImageUrl(rawUrl, assetBaseUrl = '') {
  const s = String(rawUrl || '').trim()
  if (!s) return ''
  if (/^https?:\/\//i.test(s) || s.startsWith('data:')) return s
  if (s.startsWith('/') && assetBaseUrl) return `${assetBaseUrl.replace(/\/+$/, '')}${s}`
  return s
}

// Fetch live organization-specific fields and variations for a product from its source org DB
export async function fetchOrgProductDetails(productRow) {
  if (!productRow) return null
  let dbKey = ['bead', 'crochet', 'clay'].includes(productRow.external_source)
    ? productRow.external_source
    : null

  if (!dbKey) {
    const sb = getSupabase()
    if (sb && productRow.org_id) {
      const { data } = await sb.from('organizations').select('db_key').eq('id', productRow.org_id).maybeSingle()
      dbKey = data?.db_key || null
    } else if (sb && productRow.org_name) {
      const { data } = await sb.from('organizations').select('db_key').ilike('name', productRow.org_name).maybeSingle()
      dbKey = data?.db_key || null
    }
  }

  if (!dbKey) return null
  const cfg = getAllOrgConfigs().find(c => c.dbKey === dbKey)
  if (!cfg?.dbUrl) return null

  const extId = productRow.external_id ? String(productRow.external_id).trim() : ''
  const sku = String(productRow.sku || '').trim()
  const name = String(productRow.name || '').trim()
  const orgClient = getPgPool(cfg.dbUrl)

  try {
    if (dbKey === 'bead') {
      let row = null
      if (extId) {
        const { rows } = await orgClient.query('SELECT * FROM public.products WHERE id::text = $1 LIMIT 1', [extId])
        row = rows[0] || null
      }
      if (!row && (sku || name)) {
        const { rows } = await orgClient.query(
          `SELECT * FROM public.products
           WHERE ($1 <> '' AND lower(coalesce(sku, '')) = lower($1))
              OR ($2 <> '' AND lower(coalesce(name, '')) = lower($2))
           LIMIT 1`,
          [sku, name]
        )
        row = rows[0] || null
      }
      if (!row) return null

      const fields = [
        { label: 'Catalog Status', value: row.status || 'Active' },
        ...(row.badge ? [{ label: 'Badge', value: row.badge }] : []),
        { label: 'Retail Price', value: Number(row.retail ?? row.price ?? 0), format: 'peso' },
        { label: 'Cost', value: Number(row.cost ?? 0), format: 'peso' },
        { label: 'Reorder Level', value: `${Number(row.min_stock ?? row.reorder_level ?? 0)} units` },
        ...(row.created_at ? [{ label: 'Created', value: row.created_at, format: 'date' }] : []),
        ...(row.updated_at ? [{ label: 'Last Updated', value: row.updated_at, format: 'date' }] : []),
      ]
      return {
        source: 'bead',
        sourceName: 'Bead Charms',
        description: row.description || '',
        fields,
        variations: [],
      }
    }

    if (dbKey === 'crochet') {
      let row = null
      const rawPmId = extId.startsWith('pm-') ? extId.slice(3) : extId
      if (rawPmId) {
        const { rows } = await orgClient.query(
          'SELECT * FROM public.product_management WHERE product_id::text = $1 LIMIT 1',
          [rawPmId]
        )
        row = rows[0] || null
      }
      if (!row && (sku || name)) {
        const { rows } = await orgClient.query(
          `SELECT * FROM public.product_management
           WHERE ($1 <> '' AND lower(coalesce(product_sku, '')) = lower($1))
              OR ($2 <> '' AND lower(coalesce(product_name, '')) = lower($2))
           LIMIT 1`,
          [sku, name]
        )
        row = rows[0] || null
      }
      if (!row) return null

      const { rows: fgRows } = await orgClient.query(
        'SELECT * FROM public.finished_goods WHERE product_id::text = $1 ORDER BY id ASC',
        [String(row.product_id)]
      )

      const fields = [
        { label: 'Catalog Status', value: row.product_status || 'Active' },
        { label: 'Customizable', value: row.customizable ? 'Yes' : 'No' },
        { label: 'Low Stock Threshold', value: `${Number(row.lowstock_thereshold ?? 3)} units` },
        ...(row.product_variations ? [{ label: 'Listed Variations', value: row.product_variations }] : []),
      ]
      const variations = (fgRows || []).map(v => ({
        id: String(v.id),
        name: v.variation_name || 'Standard',
        quantity: Number(v.variation_quantity ?? 0),
        image: resolveOrgImageUrl(v.variation_image, cfg.assetBaseUrl),
      }))
      return {
        source: 'crochet',
        sourceName: 'Crochet Products',
        description: row.product_description || '',
        fields,
        variations,
      }
    }

    if (dbKey === 'clay') {
      let row = null
      if (extId) {
        const { rows } = await orgClient.query(
          `SELECT p.*, c.category_name
           FROM public.products p
           LEFT JOIN public.categories c ON c.category_id = p.category_id
           WHERE p.product_id::text = $1
           LIMIT 1`,
          [extId]
        )
        row = rows[0] || null
      }
      if (!row && (sku || name)) {
        const { rows } = await orgClient.query(
          `SELECT p.*, c.category_name
           FROM public.products p
           LEFT JOIN public.categories c ON c.category_id = p.category_id
           WHERE ($1 <> '' AND lower(coalesce(p.sku, '')) = lower($1))
              OR ($2 <> '' AND lower(coalesce(p.product_name, '')) = lower($2))
           LIMIT 1`,
          [sku, name]
        )
        row = rows[0] || null
      }
      if (!row) return null

      const fields = [
        { label: 'Availability', value: row.is_available === false ? 'Unavailable' : 'Available' },
        ...(row.category_name ? [{ label: 'Source Category', value: row.category_name }] : []),
        { label: 'Low Stock Threshold', value: `${Number(row.low_stock_threshold ?? 5)} units` },
        ...(row.created_at ? [{ label: 'Created', value: row.created_at, format: 'date' }] : []),
        ...(row.updated_at ? [{ label: 'Last Updated', value: row.updated_at, format: 'date' }] : []),
      ]
      return {
        source: 'clay',
        sourceName: 'Clay Figurines',
        description: row.description || '',
        fields,
        variations: [],
      }
    }

    return null
  } catch (err) {
    console.warn(`[fetchOrgProductDetails ${dbKey}]`, err.message)
    return null
  }
}
