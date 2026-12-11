import { ensureSupabase } from '../lib/supabase.js'
import { queryCentral } from '../lib/internalDb.js'
import { broadcastChange } from '../lib/realtime.js'
import { actorName, assertOrgAccess, getUserOrgIds, isSuperAdmin } from '../middleware/auth.js'
import { mapSupplier } from '../utils/mappers.js'
import { assertValidUuid, logActivity } from '../utils/helpers.js'

export async function listSuppliers(req, res, next) {
  try {
    const allowed = !isSuperAdmin(req.user) ? [...getUserOrgIds(req.user)] : null
    if (allowed && allowed.length === 0) return res.json({ suppliers: [] })
    const filterOrgId = req.query?.orgId ? String(req.query.orgId).trim() : null
    if (filterOrgId) {
      assertValidUuid(filterOrgId, 'organization')
      assertOrgAccess(req.user, filterOrgId)
    }

    const data = await queryCentral(
      `SELECT *
         FROM public.suppliers
        WHERE is_deleted = FALSE
          AND ($1::uuid[] IS NULL OR org_id = ANY($1::uuid[]))
          AND ($2::text IS NULL OR org_id::text = $2)
        ORDER BY name ASC`,
      [allowed, filterOrgId]
    )
    res.json({ suppliers: data.map(mapSupplier) })
  } catch (err) {
    next(err)
  }
}

export async function updateSupplier(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { id } = req.params
    assertValidUuid(id, 'supplier')
    const { data: existing, error: findError } = await sb.from('suppliers').select('*').eq('id', id).maybeSingle()
    if (findError) throw findError
    if (!existing) return res.status(404).json({ error: 'Supplier not found.' })
    assertOrgAccess(req.user, existing.org_id)

    const body = req.validated
    const actor = actorName(req.user)
    const updates = { updated_by: actor }
    if (body.name !== undefined) updates.name = body.name.trim()
    if (body.contactPerson !== undefined) updates.contact_person = body.contactPerson.trim()
    if (body.email !== undefined) updates.email = body.email.trim()
    if (body.phone !== undefined) updates.phone = body.phone.trim()
    if (body.address !== undefined) updates.address = body.address.trim()
    if (body.notes !== undefined) updates.notes = body.notes.trim()

    const { data, error } = await sb.from('suppliers').update(updates).eq('id', id).select().single()
    if (error?.code === '23505') return res.status(409).json({ error: 'A supplier with this name already exists for this organization.' })
    if (error) throw error

    await logActivity(null, actor, 'Update Supplier', `Updated supplier ${data.name}`, '#3b82f6')
    broadcastChange('suppliers', 'UPDATE', { recordId: id, orgId: data.org_id, updatedBy: actor })
    res.json({ supplier: mapSupplier(data) })
  } catch (err) {
    next(err)
  }
}

export async function deleteSupplier(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { id } = req.params
    assertValidUuid(id, 'supplier')
    const { data: existing, error: findError } = await sb.from('suppliers').select('*').eq('id', id).maybeSingle()
    if (findError) throw findError
    if (!existing) return res.status(404).json({ error: 'Supplier not found.' })
    assertOrgAccess(req.user, existing.org_id)

    const actor = actorName(req.user)
    const { error } = await sb.from('suppliers').delete().eq('id', id)
    if (error) throw error

    await logActivity(null, actor, 'Delete Supplier', `Removed supplier ${existing.name}`, '#ef4444')
    broadcastChange('suppliers', 'DELETE', { recordId: id, orgId: existing.org_id, updatedBy: actor })
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}
