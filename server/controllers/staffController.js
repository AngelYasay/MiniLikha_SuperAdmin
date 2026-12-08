import { deleteStorageFileByUrl, ensureSupabase, fetchAllRows, uploadDataUrlIfNeeded } from '../lib/supabase.js'
import { broadcastChange } from '../lib/realtime.js'
import { pushChangeToOrgDb } from '../lib/orgSync.js'
import { actorName, assertOrgAccess, getUserOrgIds, isSuperAdmin } from '../middleware/auth.js'
import { mapStaff } from '../utils/mappers.js'
import { assertValidUuid, logActivity, resolveOrgList } from '../utils/helpers.js'

export async function listStaff(req, res, next) {
  try {
    const sb = ensureSupabase()
    const allowed = !isSuperAdmin(req.user) ? [...getUserOrgIds(req.user)] : null
    if (allowed && allowed.length === 0) return res.json({ staff: [] })
    const filterOrgId = req.query?.orgId ? String(req.query.orgId).trim() : null
    const data = await fetchAllRows(() => {
      let q = sb.from('staff').select('*').order('created_at', { ascending: true })
      if (allowed) q = q.overlaps('org_ids', allowed)
      if (filterOrgId) q = q.contains('org_ids', [filterOrgId])
      return q
    })
    res.json({ staff: data.map(mapStaff) })
  } catch (err) {
    next(err)
  }
}

export async function createStaff(req, res, next) {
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

    const photo = await uploadDataUrlIfNeeded(body.photo || '', 'staff-avatars')
    let staffCode = body.staffId?.trim() || ''
    if (!staffCode) {
      const { data: existingCodes } = await sb.from('staff').select('staff_code')
      const used = new Set((existingCodes || []).map(r => r.staff_code))
      let n = 1
      while (used.has(`ML-STF-${String(n).padStart(3, '0')}`)) n += 1
      staffCode = `ML-STF-${String(n).padStart(3, '0')}`
    }
    const initials = body.avatar || body.name.trim().split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)

    const { data, error } = await sb
      .from('staff')
      .insert({
        staff_code: staffCode,
        name: body.name.trim(),
        email: (body.email || '').trim(),
        phone: (body.phone || '').trim(),
        address: (body.address || '').trim(),
        role: body.role || 'Staff',
        org_id: resolved.orgId,
        org_ids: resolved.orgIds,
        orgs: resolved.orgs,
        status: body.status || 'Active',
        employment: body.employment || 'Full-time',
        hired: body.hired || '',
        avatar: initials,
        photo,
        perms: body.perms || {},
        last_login: 'Just now',
        updated_by: actor,
      })
      .select()
      .single()
    if (error) throw error

    await logActivity(null, actor, 'Create Staff', `Added ${data.name} (${data.role})`, '#22c55e')
    broadcastChange('staff', 'INSERT', { recordId: data.id, orgId: data.org_id, orgIds: data.org_ids, updatedBy: actor })
    broadcastChange('notifications', 'INSERT', { orgId: data.org_id, updatedBy: actor })

    res.status(201).json({ staff: mapStaff(data) })
  } catch (err) {
    next(err)
  }
}

export async function updateStaff(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { id } = req.params
    assertValidUuid(id, 'staff member')
    const body = req.validated

    const { data: existing, error: findErr } = await sb.from('staff').select('*').eq('id', id).maybeSingle()
    if (findErr) throw findErr
    if (!existing) return res.status(404).json({ error: 'Staff member not found.' })
    assertOrgAccess(req.user, existing.org_id, existing.org_ids)

    const actor = actorName(req.user)
    const updates = { updated_by: actor }
    if (body.name !== undefined) updates.name = body.name.trim()
    if (body.email !== undefined) updates.email = (body.email || '').trim()
    if (body.phone !== undefined) updates.phone = (body.phone || '').trim()
    if (body.address !== undefined) updates.address = (body.address || '').trim()
    if (body.role !== undefined) updates.role = body.role
    if (body.orgIds !== undefined || body.orgId !== undefined || body.orgs !== undefined) {
      const refs = body.orgIds || (body.orgId ? [body.orgId] : body.orgs) || []
      const resolved = await resolveOrgList(refs)
      updates.org_id = resolved.orgId
      updates.org_ids = resolved.orgIds
      updates.orgs = resolved.orgs
    }
    if (body.status !== undefined) updates.status = body.status
    if (body.employment !== undefined) updates.employment = body.employment || 'Full-time'
    if (body.hired !== undefined) updates.hired = body.hired || ''
    if (body.avatar !== undefined) updates.avatar = body.avatar || ''
    if (body.photo !== undefined) {
      const nextPhoto = await uploadDataUrlIfNeeded(body.photo || '', 'staff-avatars')
      if (existing.photo && existing.photo !== nextPhoto) {
        await deleteStorageFileByUrl(existing.photo)
      }
      updates.photo = nextPhoto
    }
    if (body.perms !== undefined) updates.perms = body.perms || {}

    const { data, error } = await sb.from('staff').update(updates).eq('id', id).select().single()
    if (error) throw error

    await logActivity(null, actor, 'Update Staff', `Updated ${data.name} (${data.role})`, '#3b82f6')
    await pushChangeToOrgDb({ tableName: 'staff', action: 'UPDATE', row: data, oldRow: existing })
    broadcastChange('staff', 'UPDATE', { recordId: id, orgId: data.org_id, orgIds: data.org_ids, updatedBy: actor })

    res.json({ staff: mapStaff(data) })
  } catch (err) {
    next(err)
  }
}

export async function deleteStaff(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { id } = req.params
    assertValidUuid(id, 'staff member')
    const { data: existing, error: findErr } = await sb.from('staff').select('*').eq('id', id).maybeSingle()
    if (findErr) throw findErr
    if (!existing) return res.status(404).json({ error: 'Staff member not found.' })
    assertOrgAccess(req.user, existing.org_id, existing.org_ids)

    const actor = actorName(req.user)
    await sb.from('staff').update({ updated_by: actor }).eq('id', id)
    const { error } = await sb.from('staff').delete().eq('id', id)
    if (error) throw error

    if (existing.photo) await deleteStorageFileByUrl(existing.photo)
    await logActivity(null, actor, 'Delete Staff', `Removed ${existing.name}`, '#ef4444')
    await pushChangeToOrgDb({ tableName: 'staff', action: 'DELETE', oldRow: existing })
    broadcastChange('staff', 'DELETE', { recordId: id, orgId: existing.org_id, orgIds: existing.org_ids, updatedBy: actor })

    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}
