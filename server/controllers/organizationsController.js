import { deleteStorageFileByUrl, ensureSupabase, fetchAllRows, normalizeOrgDbKey, uploadDataUrlIfNeeded } from '../lib/supabase.js'
import { getInternalAppSettingByKey, updateInternalAppSettingKeyById } from '../lib/internalDb.js'
import { broadcastChange } from '../lib/realtime.js'
import { actorName, assertOrgAccess, getUserOrgIds, isSuperAdmin } from '../middleware/auth.js'
import { mapOrg } from '../utils/mappers.js'
import { assertValidUuid, createNotification, formatShortDate, logActivity } from '../utils/helpers.js'

export async function listOrganizations(req, res, next) {
  try {
    const sb = ensureSupabase()
    const allowed = !isSuperAdmin(req.user) ? [...getUserOrgIds(req.user)] : null
    if (allowed && allowed.length === 0) return res.json({ organizations: [] })
    const data = await fetchAllRows(() => {
      let q = sb.from('organizations').select('*').order('created_at', { ascending: true })
      if (allowed) q = q.in('id', allowed)
      return q
    })
    res.json({ organizations: data.map(mapOrg) })
  } catch (err) {
    next(err)
  }
}

export async function createOrganization(req, res, next) {
  try {
    if (!isSuperAdmin(req.user)) {
      return res.status(403).json({ error: 'Only Super Admin can create organizations.' })
    }
    const sb = ensureSupabase()
    const body = req.validated
    const actor = actorName(req.user)
    const dbKey = normalizeOrgDbKey(body.dbKey || body.color || body.name)
    const cover = await uploadDataUrlIfNeeded(body.cover || '', 'org-covers')
    const payload = {
      name: body.name.trim(),
      code: (body.code || '').trim() || `ORG-${Math.floor(100 + Math.random() * 900)}`,
      db_key: dbKey,
      cover,
      color: body.color || dbKey,
      status: body.status || 'Active',
      established: body.established || formatShortDate(),
      description: body.desc || '',
      email: body.email || '',
      phone: body.phone || '',
      address: body.address || '',
      category: body.category || 'Crafts & Handmade',
      currency: body.currency || 'PHP',
      tax: String(body.tax ?? '12'),
      threshold: String(body.threshold ?? '10'),
      updated_by: actor,
    }

    const { data, error } = await sb.from('organizations').insert(payload).select().single()
    if (error) throw error

    await createNotification(null, `New organization "${data.name}" registered.`, 'success', 'organizations', {
      refType: 'organizations',
      refId: data.id,
    })
    await logActivity(null, actor, 'Create Organization', `Added ${data.name} (${data.code})`, '#22c55e')
    broadcastChange('organizations', 'INSERT', { recordId: data.id, orgId: data.id, updatedBy: actor })

    res.status(201).json({ organization: mapOrg(data) })
  } catch (err) {
    next(err)
  }
}

export async function updateOrganization(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { id } = req.params
    assertValidUuid(id, 'organization')
    const body = req.validated

    const { data: existing, error: findErr } = await sb.from('organizations').select('*').eq('id', id).maybeSingle()
    if (findErr) throw findErr
    if (!existing) return res.status(404).json({ error: 'Organization not found.' })
    assertOrgAccess(req.user, existing.id)

    const actor = actorName(req.user)
    const updates = { updated_by: actor }
    if (body.name !== undefined) updates.name = body.name.trim()
    if (body.code !== undefined) updates.code = body.code.trim()
    if (body.dbKey !== undefined) updates.db_key = body.dbKey
    if (body.cover !== undefined) {
      const nextCover = await uploadDataUrlIfNeeded(body.cover, 'org-covers')
      if (existing.cover && existing.cover !== nextCover) {
        await deleteStorageFileByUrl(existing.cover)
      }
      updates.cover = nextCover
    }
    if (body.color !== undefined) updates.color = body.color
    if (body.status !== undefined) updates.status = body.status
    if (body.desc !== undefined) updates.description = body.desc
    if (body.email !== undefined) updates.email = body.email
    if (body.phone !== undefined) updates.phone = body.phone
    if (body.address !== undefined) updates.address = body.address
    if (body.category !== undefined) updates.category = body.category
    if (body.currency !== undefined) updates.currency = body.currency
    if (body.tax !== undefined && String(body.tax).trim() !== '') {
      const n = Number(body.tax)
      if (Number.isFinite(n) && n >= 0) updates.tax = String(n)
    }
    if (body.threshold !== undefined && String(body.threshold).trim() !== '') {
      const n = Number(body.threshold)
      if (Number.isFinite(n) && n >= 0) updates.threshold = String(n)
    }

    const { data, error } = await sb.from('organizations').update(updates).eq('id', id).select().single()
    if (error) throw error

    if (data.name && existing.name && data.name !== existing.name) {
      await Promise.all([
        sb.from('products').update({ org_name: data.name }).eq('org_id', id),
        sb.from('inventory_items').update({ org_name: data.name }).eq('org_id', id),
        sb.from('raw_materials').update({ org_name: data.name }).eq('org_id', id),
        sb.from('transactions').update({ org_name: data.name }).eq('org_id', id),
        sb.from('product_categories').update({ org_name: data.name }).eq('org_id', id),
      ])

      const [{ data: custRows }, { data: staffRows }, orgSetting] = await Promise.all([
        sb.from('customers').select('id, orgs').contains('org_ids', [id]),
        sb.from('staff').select('id, orgs').contains('org_ids', [id]),
        getInternalAppSettingByKey(`org:${existing.name}`),
      ])

      await Promise.all([
        ...(custRows || []).map(c =>
          sb.from('customers').update({
            orgs: [...new Set((c.orgs || []).map(o => o === existing.name ? data.name : o))],
          }).eq('id', c.id)
        ),
        ...(staffRows || []).map(s =>
          sb.from('staff').update({
            orgs: [...new Set((s.orgs || []).map(o => o === existing.name ? data.name : o))],
          }).eq('id', s.id)
        ),
      ])

      if (orgSetting) {
        await updateInternalAppSettingKeyById(orgSetting.id, `org:${data.name}`)
        broadcastChange('app_settings', 'UPDATE', { orgId: id, updatedBy: actor })
      }

      for (const tbl of ['products', 'product_categories', 'inventory_items', 'raw_materials', 'transactions', 'customers', 'staff']) {
        broadcastChange(tbl, 'UPDATE', { orgId: id, updatedBy: actor })
      }
    }

    await logActivity(null, actor, 'Update Organization', `Updated ${data.name}`, '#3b82f6')
    broadcastChange('organizations', 'UPDATE', { recordId: id, orgId: id, updatedBy: actor })

    res.json({ organization: mapOrg(data) })
  } catch (err) {
    next(err)
  }
}

export async function deleteOrganization(req, res, next) {
  try {
    if (!isSuperAdmin(req.user)) {
      return res.status(403).json({ error: 'Only Super Admin can delete organizations.' })
    }
    const sb = ensureSupabase()
    const { id } = req.params
    assertValidUuid(id, 'organization')
    const { data: existing, error: findErr } = await sb.from('organizations').select('*').eq('id', id).maybeSingle()
    if (findErr) throw findErr
    if (!existing) return res.status(404).json({ error: 'Organization not found.' })

    const actor = actorName(req.user)
    await sb.from('organizations').update({ updated_by: actor }).eq('id', id)
    const { error } = await sb.from('organizations').delete().eq('id', id)
    if (error) throw error

    if (existing.cover) await deleteStorageFileByUrl(existing.cover)
    await logActivity(null, actor, 'Delete Organization', `Removed ${existing.name}`, '#ef4444')
    broadcastChange('organizations', 'DELETE', { recordId: id, orgId: id, updatedBy: actor })

    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}
