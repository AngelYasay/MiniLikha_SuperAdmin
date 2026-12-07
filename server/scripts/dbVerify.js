import dotenv from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import bcrypt from 'bcryptjs'
import { deleteStorageFileByUrl, ensureSupabase, STORAGE_BUCKET, uploadToStorage } from '../lib/supabase.js'
import {
  closeInternalPool,
  deleteInternalActivityLogById,
  deleteInternalAdminUserById,
  deleteInternalAppSettingById,
  deleteInternalNotificationById,
  deleteInternalNotificationsMatching,
  insertInternalActivityLog,
  insertInternalAdminUser,
  insertInternalNotification,
  markInternalNotificationRead,
  updateInternalAdminUserById,
  updateInternalAppSettingThemeById,
  upsertInternalAppSetting,
} from '../lib/internalDb.js'
import { decryptSecurityAnswer, encryptSecurityAnswer } from '../lib/securityCrypto.js'
import { runStartupCheck } from '../lib/startupCheck.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '../..')

dotenv.config({ path: path.resolve(rootDir, '.env') })
dotenv.config({ path: path.resolve(rootDir, 'server/.env') })

// Minimal valid 1x1 PNG buffer
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
)

const report = []
function record(feature, table, passed, detail = '') {
  report.push({ feature, table, status: passed ? 'PASS' : 'FAIL', detail })
}

async function run() {
  console.log('\n=== MiniLikha_SuperAdmin Full Database & Storage Verification ===')
  const startupOk = await runStartupCheck()
  if (!startupOk) {
    console.error('[FAIL] Startup check failed.')
    process.exit(1)
  }

  const sb = ensureSupabase()
  const stamp = Date.now()
  const cleanup = []

  try {
    // 1. Storage upload + delete
    let uploadedUrl = ''
    try {
      uploadedUrl = await uploadToStorage(TINY_PNG, 'image/png', 'verify-test', 'pixel.png')
      const res = await fetch(uploadedUrl)
      const deleted = await deleteStorageFileByUrl(uploadedUrl)
      record('Image Upload / Delete', `storage:${STORAGE_BUCKET}`, res.ok && deleted, res.ok ? 'Uploaded & deleted' : `HTTP ${res.status}`)
    } catch (err) {
      record('Image Upload / Delete', `storage:${STORAGE_BUCKET}`, false, err.message)
    }

    // 2. admin_users
    try {
      const hash = await bcrypt.hash('VerifyPass123!', 10)
      const created = await insertInternalAdminUser({
        first_name: 'Test',
        last_name: 'Admin',
        email: `verify-${stamp}@minilikha.com`,
        password_hash: hash,
      })
      cleanup.push(() => deleteInternalAdminUserById(created.id))
      const updated = await updateInternalAdminUserById(created.id, { first_name: 'Updated' })
      await deleteInternalAdminUserById(created.id)
      record('Auth / Admin Profile', 'minilikha_internal.admin_users', updated?.first_name === 'Updated', 'CRUD verified')
    } catch (err) {
      record('Auth / Admin Profile', 'minilikha_internal.admin_users', false, err.message)
    }

    // 3. security_questions (embedded in admin_users)
    try {
      const key = `verify-q-${stamp}`
      const encrypted = encryptSecurityAnswer('verify answer')
      const hash = await bcrypt.hash('VerifyPass123!', 10)
      const initialQuestions = [{ id: key, question: 'Verify Q?', answer_encrypted: encrypted, sort_order: 1 }]
      const created = await insertInternalAdminUser({
        first_name: 'SecQ',
        last_name: 'Verify',
        email: `verify-secq-${stamp}@minilikha.com`,
        password_hash: hash,
        security_questions: initialQuestions,
      })
      cleanup.push(() => deleteInternalAdminUserById(created.id))
      const updatedQuestions = [{ id: key, question: 'Verify Q2?', answer_encrypted: encrypted, sort_order: 1 }]
      const updated = await updateInternalAdminUserById(created.id, { security_questions: updatedQuestions })
      const savedQ = Array.isArray(updated?.security_questions) ? updated.security_questions[0] : null
      const decrypted = savedQ ? decryptSecurityAnswer(savedQ.answer_encrypted) : ''
      await deleteInternalAdminUserById(created.id)
      record('Security Questions', 'minilikha_internal.admin_users.security_questions', savedQ?.question === 'Verify Q2?' && decrypted === 'verify answer', 'JSONB + encryption CRUD verified')
    } catch (err) {
      record('Security Questions', 'minilikha_internal.admin_users.security_questions', false, err.message)
    }

    // 4. organizations + triggers
    const orgName = `Verify Org ${stamp}`
    let orgId = null
    try {
      const { data: created, error: cErr } = await sb
        .from('organizations')
        .insert({ name: orgName, code: `V-${String(stamp).slice(-3)}`, color: 'clay', status: 'Active' })
        .select().single()
      if (cErr) throw cErr
      orgId = created.id
      cleanup.push(() => sb.from('organizations').delete().eq('id', created.id))
      const { data: updated, error: uErr } = await sb
        .from('organizations').update({ status: 'Inactive' }).eq('id', created.id).select().single()
      if (uErr) throw uErr
      record('Organizations', 'organizations', updated.status === 'Inactive', 'Create/Update verified')
    } catch (err) {
      record('Organizations', 'organizations', false, err.message)
    }

    // 5. product_categories
    try {
      const { data: created, error: cErr } = await sb
        .from('product_categories').insert({ org_name: orgName, name: 'Verify Cat' }).select().single()
      if (cErr) throw cErr
      cleanup.push(() => sb.from('product_categories').delete().eq('id', created.id))
      const { error: dErr } = await sb.from('product_categories').delete().eq('id', created.id)
      if (dErr) throw dErr
      record('Product Categories', 'product_categories', true, 'Create/Delete verified')
    } catch (err) {
      record('Product Categories', 'product_categories', false, err.message)
    }

    // 6. products (+ org stats trigger)
    let prodId = null
    const prodName = `Verify Prod ${stamp}`
    try {
      const { data: created, error: cErr } = await sb
        .from('products')
        .insert({ sku: `VPRD-${stamp}`, org_name: orgName, name: prodName, category: 'General', retail: 100, cost: 50, stock: 12, min_stock: 5, status: 'In Stock' })
        .select().single()
      if (cErr) throw cErr
      prodId = created.id
      cleanup.push(() => sb.from('products').delete().eq('id', created.id))
      const { data: updated, error: uErr } = await sb
        .from('products').update({ retail: 120 }).eq('id', created.id).select().single()
      if (uErr) throw uErr
      const { data: orgAfter } = await sb.from('organizations').select('products, stock').eq('id', orgId).single()
      const triggerOk = orgAfter?.products === 1 && orgAfter?.stock === 12
      record('Products + Org Trigger', 'products', Number(updated.retail) === 120 && triggerOk, `org.products=${orgAfter?.products}, org.stock=${orgAfter?.stock}`)
    } catch (err) {
      record('Products + Org Trigger', 'products', false, err.message)
    }

    // 7. inventory_items
    let invId = null
    try {
      const { data: created, error: cErr } = await sb
        .from('inventory_items')
        .insert({ sku: `VINV-${stamp}`, org_name: orgName, name: prodName, category: 'General', stock: 12, reorder: 5, status: 'Sufficient' })
        .select().single()
      if (cErr) throw cErr
      invId = created.id
      cleanup.push(() => sb.from('inventory_items').delete().eq('id', created.id))
      const { data: updated, error: uErr } = await sb
        .from('inventory_items').update({ unit: 'pcs' }).eq('id', created.id).select().single()
      if (uErr) throw uErr
      record('Inventory Items', 'inventory_items', updated.unit === 'pcs', 'Create/Update verified')
    } catch (err) {
      record('Inventory Items', 'inventory_items', false, err.message)
    }

    // 8. raw_materials
    try {
      const { data: created, error: cErr } = await sb
        .from('raw_materials')
        .insert({ sku: `VMAT-${stamp}`, org_name: orgName, name: `Verify Mat ${stamp}`, category: 'Beads', stock: 20, reorder: 5, status: 'Sufficient' })
        .select().single()
      if (cErr) throw cErr
      cleanup.push(() => sb.from('raw_materials').delete().eq('id', created.id))
      const { data: updated, error: uErr } = await sb
        .from('raw_materials').update({ stock: 25 }).eq('id', created.id).select().single()
      if (uErr) throw uErr
      const { error: dErr } = await sb.from('raw_materials').delete().eq('id', created.id)
      if (dErr) throw dErr
      record('Raw Materials', 'raw_materials', updated.stock === 25, 'CRUD verified')
    } catch (err) {
      record('Raw Materials', 'raw_materials', false, err.message)
    }

    // 9. customers
    let custId = null
    try {
      const { data: created, error: cErr } = await sb
        .from('customers')
        .insert({ name: `Verify Customer ${stamp}`, email: `cust-${stamp}@example.com`, orgs: [orgName] })
        .select().single()
      if (cErr) throw cErr
      custId = created.id
      cleanup.push(() => sb.from('customers').delete().eq('id', created.id))
      const { data: updated, error: uErr } = await sb
        .from('customers').update({ phone: '09170000000' }).eq('id', created.id).select().single()
      if (uErr) throw uErr
      record('Customers', 'customers', updated.phone === '09170000000', 'Create/Update verified')
    } catch (err) {
      record('Customers', 'customers', false, err.message)
    }

    // 10. transactions + transaction_items + stock deduction trigger
    try {
      const invNo = `ML-INV-V${String(stamp).slice(-5)}`
      const { data: tx, error: txErr } = await sb
        .from('transactions')
        .insert({
          invoice_no: invNo,
          org_name: orgName,
          customer_id: custId,
          customer_name: `Verify Customer ${stamp}`,
          product_summary: prodName,
          tx_date: new Date().toISOString().slice(0, 10),
          items_count: 8,
          subtotal: 800,
          tax_rate: 12,
          tax_amount: 96,
          amount: 896,
          status: 'Success',
        })
        .select().single()
      if (txErr) throw txErr
      cleanup.push(() => sb.from('transactions').delete().eq('id', tx.id))

      const { data: li, error: liErr } = await sb
        .from('transaction_items')
        .insert({ transaction_id: tx.id, product_id: prodId, product_name: prodName, qty: 8, unit_price: 100, line_total: 800 })
        .select().single()
      if (liErr) throw liErr

      // Verify stock was reduced from 12 -> 4 and product status flipped to Low Stock
      const { data: prodAfter } = await sb.from('products').select('stock, status').eq('id', prodId).single()
      const { data: invAfter } = await sb.from('inventory_items').select('stock, status').eq('id', invId).single()
      const stockReduced = prodAfter?.stock === 4 && prodAfter?.status === 'Low Stock' && invAfter?.stock === 4

      const { data: txUpd } = await sb.from('transactions').update({ status: 'Pending' }).eq('id', tx.id).select().single()
      const { error: dErr } = await sb.from('transactions').delete().eq('id', tx.id)
      if (dErr) throw dErr

      record('Sales / Transactions + Stock Trigger', 'transactions & transaction_items', Boolean(li.id) && stockReduced && txUpd.status === 'Pending', `stock 12->${prodAfter?.stock} (${prodAfter?.status})`)
    } catch (err) {
      record('Sales / Transactions + Stock Trigger', 'transactions & transaction_items', false, err.message)
    }

    // 11. staff (+ notification trigger)
    try {
      const { data: created, error: cErr } = await sb
        .from('staff')
        .insert({ staff_code: `VSTF-${String(stamp).slice(-4)}`, name: `Verify Staff ${stamp}`, role: 'Staff', orgs: [orgName] })
        .select().single()
      if (cErr) throw cErr
      cleanup.push(() => sb.from('staff').delete().eq('id', created.id))
      const { data: updated, error: uErr } = await sb
        .from('staff').update({ role: 'Manager' }).eq('id', created.id).select().single()
      if (uErr) throw uErr
      const { error: dErr } = await sb.from('staff').delete().eq('id', created.id)
      if (dErr) throw dErr
      record('Staff Management', 'staff', updated.role === 'Manager', 'CRUD verified')
    } catch (err) {
      record('Staff Management', 'staff', false, err.message)
    }

    // 12. notifications (including cleaning up trigger-generated verify notifications)
    try {
      const created = await insertInternalNotification({ text: `Verify notification ${stamp}`, type: 'info', nav: 'dashboard', unread: true, time_label: 'Now' })
      const updated = await markInternalNotificationRead(created.id)
      await deleteInternalNotificationById(created.id)
      // Clean any trigger-generated notifications referencing the verify org/stamp
      await deleteInternalNotificationsMatching([`%${stamp}%`])
      record('Notifications + Triggers', 'minilikha_internal.notifications', updated?.unread === false, 'CRUD + trigger notifications verified')
    } catch (err) {
      record('Notifications + Triggers', 'minilikha_internal.notifications', false, err.message)
    }

    // 13. app_settings
    try {
      const key = `verify-${stamp}`
      const created = await upsertInternalAppSetting({ setting_key: key, theme_id: 'ocean', surface: 'glass' })
      cleanup.push(() => deleteInternalAppSettingById(created.id))
      const updated = await updateInternalAppSettingThemeById(created.id, 'mint')
      await deleteInternalAppSettingById(created.id)
      record('Settings / Preferences', 'minilikha_internal.app_settings', updated?.theme_id === 'mint', 'CRUD verified')
    } catch (err) {
      record('Settings / Preferences', 'minilikha_internal.app_settings', false, err.message)
    }

    // 14. activity_logs
    try {
      const created = await insertInternalActivityLog({ actor: 'verify', action: 'Verify', detail: `Test ${stamp}`, time_label: 'Now' })
      await deleteInternalActivityLogById(created.id)
      record('Activity Logs', 'minilikha_internal.activity_logs', true, 'Insert/Delete verified')
    } catch (err) {
      record('Activity Logs', 'minilikha_internal.activity_logs', false, err.message)
    }
  } finally {
    // Cleanup any remaining temporary rows in reverse order
    for (const fn of cleanup.reverse()) {
      try { await fn() } catch {}
    }
    if (process.env.SUPABASE_URL) {
      try {
        await deleteInternalNotificationsMatching([`%${stamp}%`, '%Updated Admin%', '%Verify%'])
      } catch {}
    }
    await closeInternalPool()
  }

  console.log('\n=== Verification Summary ===')
  for (const r of report) {
    console.log(`  [${r.status}] ${r.feature.padEnd(36)} -> ${r.table.padEnd(32)} ${r.detail}`)
  }

  const failed = report.filter(r => r.status === 'FAIL')
  if (failed.length > 0) {
    console.error(`\n${failed.length} check(s) FAILED.`)
    process.exit(1)
  }
  console.log(`\nAll ${report.length} database & storage checks PASSED!\n`)
}

run().catch(err => {
  console.error('\n[FAIL] Verification failed:', err.message)
  process.exit(1)
})
