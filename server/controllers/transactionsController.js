import { ensureSupabase, fetchAllRows } from '../lib/supabase.js'
import { broadcastChange } from '../lib/realtime.js'
import { pushChangeToOrgDb } from '../lib/orgSync.js'
import { actorName, assertOrgAccess, getUserOrgIds, isSuperAdmin } from '../middleware/auth.js'
import { mapTransaction } from '../utils/mappers.js'
import { isUuid, logActivity, resolveOrg } from '../utils/helpers.js'

async function recalcCustomerStatsForRef(sb, customerId, customerName, actor) {
  let cust = null
  if (customerId) {
    const { data, error } = await sb.from('customers').select('*').eq('id', customerId).maybeSingle()
    if (error) throw error
    cust = data
  }
  if (!cust && customerName) {
    const { data, error } = await sb.from('customers').select('*').ilike('name', customerName.trim()).limit(1).maybeSingle()
    if (error) throw error
    cust = data
  }
  if (!cust) return

  let byNameQuery = sb.from('transactions')
    .select('id, amount, tx_date')
    .is('customer_id', null)
    .ilike('customer_name', cust.name)
    .neq('status', 'Failed')
  const orgIds = Array.isArray(cust.org_ids) && cust.org_ids.length
    ? cust.org_ids
    : (cust.org_id ? [cust.org_id] : [])
  if (orgIds.length) byNameQuery = byNameQuery.in('org_id', orgIds)
  const [byIdResult, byNameResult] = await Promise.all([
    sb.from('transactions').select('id, amount, tx_date').eq('customer_id', cust.id).neq('status', 'Failed'),
    byNameQuery,
  ])
  if (byIdResult.error) throw byIdResult.error
  if (byNameResult.error) throw byNameResult.error

  const unique = new Map()
  for (const r of [...(byIdResult.data || []), ...(byNameResult.data || [])]) {
    if (r?.id) unique.set(r.id, r)
  }
  const rows = [...unique.values()]
  const orders = rows.length
  const total = Math.round(rows.reduce((s, r) => s + Number(r.amount || 0), 0) * 100) / 100
  const dates = rows.map(r => r.tx_date).filter(Boolean).sort()
  const last_order = dates.length ? dates[dates.length - 1] : ''

  const { data, error } = await sb
    .from('customers')
    .update({ orders, total, last_order, updated_by: actor })
    .eq('id', cust.id)
    .select()
    .single()
  if (error) throw error

  broadcastChange('customers', 'UPDATE', {
    recordId: data.id,
    orgId: data.org_id,
    orgIds: data.org_ids,
    updatedBy: actor,
  })
  return data
}

async function findCustomerForSale(sb, orgId, name) {
  const normalizedName = name.trim().toLowerCase()
  const { data, error } = await sb
    .from('customers')
    .select('*')
    .ilike('name', name.trim())
    .limit(100)
  if (error) throw error

  const matches = (data || []).filter(customer =>
    String(customer.name || '').trim().toLowerCase() === normalizedName
  )
  const orgMatches = matches.filter(customer =>
    String(customer.org_id || '') === String(orgId) ||
    (Array.isArray(customer.org_ids) && customer.org_ids.map(String).includes(String(orgId)))
  )

  if (orgMatches.length === 1) return orgMatches[0]
  if (orgMatches.length > 1 || matches.length > 1) {
    const err = new Error(`More than one customer is named "${name.trim()}". Use a unique customer name before recording this sale.`)
    err.status = 409
    throw err
  }
  return matches[0] || null
}

export async function listTransactions(req, res, next) {
  try {
    const sb = ensureSupabase()
    const allowed = !isSuperAdmin(req.user) ? [...getUserOrgIds(req.user)] : null
    if (allowed && allowed.length === 0) return res.json({ transactions: [] })
    const filterOrgId = req.query?.orgId ? String(req.query.orgId).trim() : null
    const data = await fetchAllRows(() => {
      let q = sb.from('transactions').select('*, transaction_items(*)').order('created_at', { ascending: false })
      if (allowed) q = q.in('org_id', allowed)
      if (filterOrgId) q = q.eq('org_id', filterOrgId)
      return q
    })

    res.json({
      transactions: data.map(row => mapTransaction(row, row.transaction_items || [])),
    })
  } catch (err) {
    next(err)
  }
}

export async function createTransaction(req, res, next) {
  try {
    const sb = ensureSupabase()
    const body = req.validated
    const org = await resolveOrg(sb, body.orgId || body.org)
    if (!org) return res.status(400).json({ error: 'Valid organization is required.' })
    assertOrgAccess(req.user, org.id)

    const actor = actorName(req.user)
    const lines = body.lineItems || []
    if (!lines.length) return res.status(400).json({ error: 'At least one line item is required.' })

    const taxRate = body.taxRate !== undefined ? Number(body.taxRate) : Number(org.tax ?? 12)
    const subtotal = lines.reduce((s, li) => s + Number(li.qty) * Number(li.price), 0)
    const taxAmount = Math.round(subtotal * (taxRate / 100) * 100) / 100
    const amount = Math.round((subtotal + taxAmount) * 100) / 100
    const itemsCount = lines.reduce((s, li) => s + Number(li.qty), 0)
    const first = lines[0]
    const productSummary = lines.length > 1 ? `${first.name.trim()} (+${lines.length - 1} more)` : first.name.trim()

    const { data: invoiceNo, error: invErr } = await sb.rpc('next_invoice_number', {
      org_name_param: org.name,
      custom_prefix: null,
    })
    if (invErr || !invoiceNo) {
      throw invErr || new Error('Failed to generate unique invoice number.')
    }

    const custMatch = await findCustomerForSale(sb, org.id, body.customer)

    let { data: txRow, error: txErr } = await sb
      .from('transactions')
      .insert({
        invoice_no: invoiceNo,
        org_id: org.id,
        org_name: org.name,
        customer_id: custMatch?.id || null,
        customer_name: body.customer.trim(),
        product_summary: productSummary,
        division: body.division || first.division || org.category || 'General',
        tx_date: body.date || new Date().toISOString().slice(0, 10),
        items_count: itemsCount,
        subtotal: Math.round(subtotal * 100) / 100,
        tax_rate: taxRate,
        tax_amount: taxAmount,
        amount,
        payment_method: body.payment || 'Cash',
        status: body.status || 'Success',
        updated_by: actor,
      })
      .select()
      .single()
    if (txErr) throw txErr

    const itemInserts = lines.map(li => ({
      transaction_id: txRow.id,
      product_id: isUuid(li.productId) ? li.productId : null,
      product_name: li.name.trim(),
      division: li.division || '',
      qty: Number(li.qty),
      unit_price: Number(li.price),
      line_total: Math.round(Number(li.qty) * Number(li.price) * 100) / 100,
    }))

    // Database trigger trg_tx_item_deduct_stock deducts product/inventory stock automatically on INSERT when status='Success'
    const { data: insertedItems, error: liErr } = await sb.from('transaction_items').insert(itemInserts).select()
    if (liErr) throw liErr

    if ((txRow.status || 'Success') === 'Success') {
      const affectedProductIds = [...new Set((insertedItems || []).map(i => i.product_id).filter(Boolean))]
      for (const pid of affectedProductIds) {
        const { data: updatedProd } = await sb.from('products').select('*').eq('id', pid).maybeSingle()
        if (updatedProd) {
          await pushChangeToOrgDb({ tableName: 'products', action: 'UPDATE', row: updatedProd })
        }
      }
    }

    let customer = custMatch
    if (!customer) {
      const { data, error } = await sb
        .from('customers')
        .insert({
          name: body.customer.trim(),
          email: '',
          phone: '',
          org_id: org.id,
          org_ids: [org.id],
          orgs: [org.name],
          orders: 0,
          total: 0,
          last_order: '',
          updated_by: actor,
        })
        .select()
        .single()
      if (error) throw error
      customer = data
    } else {
      const nextOrgs = [...new Set([...(customer.orgs || []), org.name])]
      const nextOrgIds = [...new Set([...(customer.org_ids || []).map(String), String(org.id)])]
      if (nextOrgs.length !== (customer.orgs || []).length || nextOrgIds.length !== (customer.org_ids || []).length) {
        const { data, error } = await sb
          .from('customers')
          .update({
            org_id: customer.org_id || org.id,
            org_ids: nextOrgIds,
            orgs: nextOrgs,
            updated_by: actor,
          })
          .eq('id', customer.id)
          .select()
          .single()
        if (error) throw error
        customer = data
      }
    }

    if (txRow.customer_id !== customer.id) {
      const { data, error } = await sb
        .from('transactions')
        .update({ customer_id: customer.id })
        .eq('id', txRow.id)
        .select()
        .single()
      if (error) throw error
      txRow = data
    }
    customer = await recalcCustomerStatsForRef(sb, customer.id, customer.name, actor) || customer
    await pushChangeToOrgDb({ tableName: 'customers', action: custMatch ? 'UPDATE' : 'INSERT', row: customer })

    await logActivity(null, actor, 'New Sale', `${txRow.invoice_no} · ${txRow.customer_name} (${org.name})`, '#22c55e')
    broadcastChange('transactions', 'INSERT', { recordId: txRow.id, orgId: org.id, updatedBy: actor })
    broadcastChange('products', 'UPDATE', { orgId: org.id, updatedBy: actor })
    broadcastChange('inventory_items', 'UPDATE', { orgId: org.id, updatedBy: actor })
    broadcastChange('organizations', 'UPDATE', { recordId: org.id, orgId: org.id, updatedBy: actor })
    broadcastChange('notifications', 'INSERT', { orgId: org.id, updatedBy: actor })

    res.status(201).json({ transaction: mapTransaction(txRow, insertedItems || []) })
  } catch (err) {
    next(err)
  }
}

export async function updateTransactionStatus(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { id } = req.params
    const { status } = req.validated
    const col = isUuid(id) ? 'id' : 'invoice_no'

    const { data: existing, error: findErr } = await sb.from('transactions').select('*').eq(col, id).maybeSingle()
    if (findErr) throw findErr
    if (!existing) return res.status(404).json({ error: 'Transaction not found.' })
    assertOrgAccess(req.user, existing.org_id)

    const actor = actorName(req.user)
    const { data, error } = await sb
      .from('transactions')
      .update({ status, updated_by: actor })
      .eq(col, id)
      .select('*, transaction_items(*)')
      .single()
    if (error) throw error

    await logActivity(null, actor, 'Update Sale Status', `${data.invoice_no} marked as ${status}`, '#3b82f6')
    await pushChangeToOrgDb({ tableName: 'transactions', action: 'UPDATE', row: data, oldRow: existing })
    await recalcCustomerStatsForRef(sb, data.customer_id, data.customer_name, actor)
    broadcastChange('transactions', 'UPDATE', { recordId: data.id, orgId: data.org_id, updatedBy: actor })
    broadcastChange('organizations', 'UPDATE', { recordId: data.org_id, orgId: data.org_id, updatedBy: actor })

    res.json({ transaction: mapTransaction(data, data.transaction_items || []) })
  } catch (err) {
    next(err)
  }
}

export async function deleteTransaction(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { id } = req.params
    const col = isUuid(id) ? 'id' : 'invoice_no'

    const { data: existing, error: findErr } = await sb.from('transactions').select('*').eq(col, id).maybeSingle()
    if (findErr) throw findErr
    if (!existing) return res.status(404).json({ error: 'Transaction not found.' })
    assertOrgAccess(req.user, existing.org_id)

    const actor = actorName(req.user)
    await sb.from('transactions').update({ updated_by: actor }).eq(col, id)
    const { error } = await sb.from('transactions').delete().eq(col, id)
    if (error) throw error

    await logActivity(null, actor, 'Delete Sale', `Removed transaction ${existing.invoice_no}`, '#ef4444')
    await pushChangeToOrgDb({ tableName: 'transactions', action: 'DELETE', oldRow: existing })
    await recalcCustomerStatsForRef(sb, existing.customer_id, existing.customer_name, actor)
    broadcastChange('transactions', 'DELETE', { recordId: existing.id, orgId: existing.org_id, updatedBy: actor })
    broadcastChange('organizations', 'UPDATE', { recordId: existing.org_id, orgId: existing.org_id, updatedBy: actor })

    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}
