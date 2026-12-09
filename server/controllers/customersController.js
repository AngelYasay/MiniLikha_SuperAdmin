import { ensureSupabase, fetchAllRows } from '../lib/supabase.js'
import { broadcastChange } from '../lib/realtime.js'
import { pushChangeToOrgDb } from '../lib/orgSync.js'
import { actorName, assertOrgAccess, getUserOrgIds, isSuperAdmin } from '../middleware/auth.js'
import { mapCustomer } from '../utils/mappers.js'
import { assertValidUuid, logActivity, resolveOrgList } from '../utils/helpers.js'

export async function listCustomers(req, res, next) {
  try {
    const sb = ensureSupabase()
    const allowed = !isSuperAdmin(req.user) ? [...getUserOrgIds(req.user)] : null
    if (allowed && allowed.length === 0) return res.json({ customers: [] })
    const filterOrgId = req.query?.orgId ? String(req.query.orgId).trim() : null
    const data = await fetchAllRows(() => {
      let q = sb.from('customers').select('*').order('created_at', { ascending: false })
      if (allowed) q = q.overlaps('org_ids', allowed)
      if (filterOrgId) q = q.contains('org_ids', [filterOrgId])
      return q
    })
    res.json({ customers: data.map(mapCustomer) })
  } catch (err) {
    next(err)
  }
}

export async function createCustomer(req, res, next) {
  try {
    const sb = ensureSupabase()
    const body = req.validated
    const actor = actorName(req.user)
    const refs = body.orgIds || (body.orgId ? [body.orgId] : body.orgs) || []
    const resolved = await resolveOrgList(refs)
    if (!isSuperAdmin(req.user)) {
      if (resolved.orgIds.length === 0) {
        const fallback = await resolveOrgList([...getUserOrgIds(req.user)])
        resolved.orgId = fallback.orgId
        resolved.orgIds = fallback.orgIds
        resolved.orgs = fallback.orgs
      }
      assertOrgAccess(req.user, resolved.orgId, resolved.orgIds)
    }

    const { data, error } = await sb
      .from('customers')
      .insert({
        name: body.name.trim(),
        email: (body.email || '').trim(),
        phone: (body.phone || '').trim(),
        org_id: resolved.orgId,
        org_ids: resolved.orgIds,
        orgs: resolved.orgs,
        orders: Number(body.orders ?? 0),
        total: Number(body.total ?? 0),
        last_order: body.last || '',
        updated_by: actor,
      })
      .select()
      .single()
    if (error) throw error

    await logActivity(null, actor, 'Create Customer', `Added customer ${data.name}`, '#22c55e')
    await pushChangeToOrgDb({ tableName: 'customers', action: 'INSERT', row: data })
    broadcastChange('customers', 'INSERT', { recordId: data.id, orgId: data.org_id, orgIds: data.org_ids, updatedBy: actor })

    res.status(201).json({ customer: mapCustomer(data) })
  } catch (err) {
    next(err)
  }
}

export async function updateCustomer(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { id } = req.params
    assertValidUuid(id, 'customer')
    const body = req.validated

    const { data: existing, error: findErr } = await sb.from('customers').select('*').eq('id', id).maybeSingle()
    if (findErr) throw findErr
    if (!existing) return res.status(404).json({ error: 'Customer not found.' })
    assertOrgAccess(req.user, existing.org_id, existing.org_ids)

    const actor = actorName(req.user)
    const updates = { updated_by: actor }
    if (body.name !== undefined) updates.name = body.name.trim()
    if (body.email !== undefined) updates.email = (body.email || '').trim()
    if (body.phone !== undefined) updates.phone = (body.phone || '').trim()
    if (body.orgIds !== undefined || body.orgId !== undefined || body.orgs !== undefined) {
      const refs = body.orgIds || (body.orgId ? [body.orgId] : body.orgs) || []
      const resolved = await resolveOrgList(refs)
      updates.org_id = resolved.orgId
      updates.org_ids = resolved.orgIds
      updates.orgs = resolved.orgs
    }
    if (body.orders !== undefined) updates.orders = Number(body.orders)
    if (body.total !== undefined) updates.total = Number(body.total)
    if (body.last !== undefined) updates.last_order = body.last ?? ''

    const { data, error } = await sb.from('customers').update(updates).eq('id', id).select().single()
    if (error) throw error

    await logActivity(null, actor, 'Update Customer', `Updated customer ${data.name}`, '#3b82f6')
    await pushChangeToOrgDb({ tableName: 'customers', action: 'UPDATE', row: data, oldRow: existing })
    broadcastChange('customers', 'UPDATE', { recordId: id, orgId: data.org_id, orgIds: data.org_ids, updatedBy: actor })

    res.json({ customer: mapCustomer(data) })
  } catch (err) {
    next(err)
  }
}

export async function deleteCustomer(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { id } = req.params
    assertValidUuid(id, 'customer')
    const { data: existing, error: findErr } = await sb.from('customers').select('*').eq('id', id).maybeSingle()
    if (findErr) throw findErr
    if (!existing) return res.status(404).json({ error: 'Customer not found.' })
    assertOrgAccess(req.user, existing.org_id, existing.org_ids)

    const actor = actorName(req.user)
    await sb.from('customers').update({ updated_by: actor }).eq('id', id)
    const { error } = await sb.from('customers').delete().eq('id', id)
    if (error) throw error

    await logActivity(null, actor, 'Delete Customer', `Removed customer ${existing.name}`, '#ef4444')
    await pushChangeToOrgDb({ tableName: 'customers', action: 'DELETE', oldRow: existing })
    broadcastChange('customers', 'DELETE', { recordId: id, orgId: existing.org_id, orgIds: existing.org_ids, updatedBy: actor })

    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}
