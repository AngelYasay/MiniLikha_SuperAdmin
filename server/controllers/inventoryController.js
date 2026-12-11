import { deleteStorageFileByUrl, ensureSupabase, fetchAllRows, uploadDataUrlIfNeeded } from '../lib/supabase.js'
import { queryCentral } from '../lib/internalDb.js'
import { broadcastChange } from '../lib/realtime.js'
import { pushChangeToOrgDb } from '../lib/orgSync.js'
import { actorName, assertOrgAccess, getUserOrgIds, isSuperAdmin } from '../middleware/auth.js'
import { mapInventory, mapMaterial } from '../utils/mappers.js'
import {
  assertValidUuid,
  computeInventoryStatus,
  computeProductStatus,
  formatShortDate,
  logActivity,
  resolveOrg,
} from '../utils/helpers.js'

function productToInventoryItem(p) {
  const reorder = Number(p.min_stock ?? 10)
  const stock = Number(p.stock ?? 0)
  return {
    id: `prod-${p.id}`,
    sku: p.sku,
    orgId: p.org_id || null,
    org: p.org_name,
    name: p.name,
    category: p.category || 'General',
    stock,
    reorder,
    unit: 'units',
    status: computeInventoryStatus(stock, reorder),
    audited: p.updated_at ? new Date(p.updated_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Live catalog',
    image: p.image || '',
    source: 'product',
    updatedBy: p.updated_by || '',
    updatedAt: p.updated_at || '',
  }
}

function makeInventoryHandlers(tableName, mapper, defaultUnit, prefix) {
  const isMaterial = tableName === 'raw_materials'

  return {
    async list(req, res, next) {
      try {
        const sb = ensureSupabase()
        const allowed = !isSuperAdmin(req.user) ? [...getUserOrgIds(req.user)] : null
        if (allowed && allowed.length === 0) return res.json({ items: [] })
        const filterOrgId = req.query?.orgId ? String(req.query.orgId).trim() : null

        const data = await queryCentral(
          `SELECT *
             FROM public.${tableName}
            WHERE ($1::uuid[] IS NULL OR org_id = ANY($1::uuid[]))
              AND ($2::text IS NULL OR org_id::text = $2)
            ORDER BY created_at DESC`,
          [allowed, filterOrgId]
        )
        const items = data.map(mapper)

        if (!isMaterial) {
          const prods = await queryCentral(
            `SELECT *
               FROM public.products
              WHERE ($1::uuid[] IS NULL OR org_id = ANY($1::uuid[]))
                AND ($2::text IS NULL OR org_id::text = $2)
              ORDER BY created_at DESC`,
            [allowed, filterOrgId]
          )
          const trackedKeys = new Set(items.map(i => `${i.org}::${i.sku || i.name}`))
          for (const p of prods) {
            const key = `${p.org_name}::${p.sku || p.name}`
            if (!trackedKeys.has(key)) {
              items.push(productToInventoryItem(p))
            }
          }
        }

        res.json({ items })
      } catch (err) {
        next(err)
      }
    },

    async create(req, res, next) {
      try {
        const sb = ensureSupabase()
        const body = req.validated
        const org = await resolveOrg(sb, body.orgId || body.org)
        if (!org) return res.status(400).json({ error: 'Valid organization is required.' })
        assertOrgAccess(req.user, org.id)

        const actor = actorName(req.user)
        const stock = Number(body.stock ?? 0)
        const reorder = body.reorder !== undefined ? Number(body.reorder) : Number(org.threshold || 10)
        const status = computeInventoryStatus(stock, reorder)
        const image = await uploadDataUrlIfNeeded(body.image || '', tableName)
        const sku = body.sku?.trim() || `${prefix}-${String(Date.now()).slice(-4)}`

        const rowPayload = {
          sku,
          org_id: org.id,
          org_name: org.name,
          name: body.name.trim(),
          category: body.category?.trim() || (isMaterial ? 'Beads' : 'General'),
          stock,
          reorder,
          unit: body.unit?.trim() || defaultUnit,
          status,
          audited: body.audited || formatShortDate(),
          image: image || '',
          updated_by: actor,
        }
        if (isMaterial) rowPayload.supplier = body.supplier?.trim() || ''

        const { data, error } = await sb.from(tableName).insert(rowPayload).select().single()
        if (error) throw error

        await logActivity(null, actor, isMaterial ? 'Create Material' : 'Create Inventory', `Added ${data.name}`, '#22c55e')
        await pushChangeToOrgDb({ tableName, action: 'INSERT', row: data })
        broadcastChange(tableName, 'INSERT', { recordId: data.id, orgId: data.org_id, updatedBy: actor })

        res.status(201).json({ item: mapper(data) })
      } catch (err) {
        next(err)
      }
    },

    async update(req, res, next) {
      try {
        const sb = ensureSupabase()
        const { id } = req.params
        const body = req.validated
        const actor = actorName(req.user)

        // Update product-backed inventory entry (`prod-<productId>`)
        if (!isMaterial && String(id).startsWith('prod-')) {
          const prodId = String(id).slice(5)
          assertValidUuid(prodId, 'product')
          const { data: prod, error: findErr } = await sb.from('products').select('*').eq('id', prodId).maybeSingle()
          if (findErr) throw findErr
          if (!prod) return res.status(404).json({ error: 'Item not found.' })
          assertOrgAccess(req.user, prod.org_id)

          let orgId = prod.org_id
          let orgName = prod.org_name
          if (body.orgId || body.org) {
            const resolved = await resolveOrg(sb, body.orgId || body.org)
            if (!resolved) return res.status(400).json({ error: 'Referenced organization does not exist.' })
            assertOrgAccess(req.user, resolved.id)
            orgId = resolved.id
            orgName = resolved.name
          }

          const stock = body.stock !== undefined ? Number(body.stock) : prod.stock
          const reorder = body.reorder !== undefined ? Number(body.reorder) : prod.min_stock
          let image = prod.image
          if (body.image !== undefined) {
            const nextImg = await uploadDataUrlIfNeeded(body.image, 'products')
            if (prod.image && prod.image !== nextImg) await deleteStorageFileByUrl(prod.image)
            image = nextImg
          }
          const { data: updated, error: updErr } = await sb
            .from('products')
            .update({
              name: body.name !== undefined ? body.name.trim() : prod.name,
              org_id: orgId,
              org_name: orgName,
              category: body.category !== undefined ? body.category.trim() : prod.category,
              stock,
              min_stock: reorder,
              status: computeProductStatus(stock, reorder),
              image: image || '',
              updated_by: actor,
            })
            .eq('id', prodId)
            .select()
            .single()
          if (updErr) throw updErr

          await logActivity(null, actor, 'Update Inventory', `Updated ${updated.name} (${stock} units)`, '#3b82f6')
          await pushChangeToOrgDb({ tableName: 'products', action: 'UPDATE', row: updated, oldRow: prod })
          broadcastChange('products', 'UPDATE', { recordId: prodId, orgId: updated.org_id, updatedBy: actor })
          broadcastChange('inventory_items', 'UPDATE', { recordId: prodId, orgId: updated.org_id, updatedBy: actor })

          return res.json({ item: productToInventoryItem(updated) })
        }

        assertValidUuid(id, isMaterial ? 'material' : 'inventory item')
        const { data: existing, error: findErr } = await sb.from(tableName).select('*').eq('id', id).maybeSingle()
        if (findErr) throw findErr
        if (!existing) return res.status(404).json({ error: 'Item not found.' })
        assertOrgAccess(req.user, existing.org_id)

        let orgId = existing.org_id
        let orgName = existing.org_name
        if (body.orgId || body.org) {
          const resolved = await resolveOrg(sb, body.orgId || body.org)
          if (!resolved) return res.status(400).json({ error: 'Referenced organization does not exist.' })
          assertOrgAccess(req.user, resolved.id)
          orgId = resolved.id
          orgName = resolved.name
        }

        const stock = body.stock !== undefined ? Number(body.stock) : existing.stock
        const reorder = body.reorder !== undefined ? Number(body.reorder) : existing.reorder
        const status = computeInventoryStatus(stock, reorder)
        let image = existing.image
        if (body.image !== undefined) {
          const nextImg = await uploadDataUrlIfNeeded(body.image, tableName)
          if (existing.image && existing.image !== nextImg) await deleteStorageFileByUrl(existing.image)
          image = nextImg
        }

        const updates = {
          org_id: orgId,
          org_name: orgName,
          name: body.name !== undefined ? body.name.trim() : existing.name,
          category: body.category !== undefined ? body.category.trim() : existing.category,
          stock,
          reorder,
          unit: body.unit !== undefined ? body.unit.trim() : existing.unit,
          status,
          audited: formatShortDate(),
          image: image || '',
          updated_by: actor,
        }
        if (isMaterial) updates.supplier = body.supplier !== undefined ? body.supplier.trim() : (existing.supplier || '')

        const { data, error } = await sb.from(tableName).update(updates).eq('id', id).select().single()
        if (error) throw error

        await logActivity(null, actor, isMaterial ? 'Update Material' : 'Update Inventory', `Updated ${data.name} (${stock} ${data.unit})`, '#3b82f6')
        await pushChangeToOrgDb({ tableName, action: 'UPDATE', row: data, oldRow: existing })
        broadcastChange(tableName, 'UPDATE', { recordId: id, orgId: data.org_id, updatedBy: actor })

        res.json({ item: mapper(data) })
      } catch (err) {
        next(err)
      }
    },

    async restock(req, res, next) {
      try {
        const sb = ensureSupabase()
        const { id } = req.params
        const { quantity } = req.validated
        const actor = actorName(req.user)

        if (!isMaterial && String(id).startsWith('prod-')) {
          const prodId = String(id).slice(5)
          assertValidUuid(prodId, 'product')
          const { data: prod, error: findErr } = await sb.from('products').select('*').eq('id', prodId).maybeSingle()
          if (findErr) throw findErr
          if (!prod) return res.status(404).json({ error: 'Item not found.' })
          assertOrgAccess(req.user, prod.org_id)

          const stock = Number(prod.stock || 0) + Number(quantity)
          const reorder = Number(prod.min_stock ?? 10)
          const { data: updated, error: updErr } = await sb
            .from('products')
            .update({ stock, status: computeProductStatus(stock, reorder), updated_by: actor })
            .eq('id', prodId)
            .select()
            .single()
          if (updErr) throw updErr

          await logActivity(null, actor, 'Restock', `Restocked ${updated.name} (+${quantity})`, '#22c55e')
          await pushChangeToOrgDb({ tableName: 'products', action: 'UPDATE', row: updated, oldRow: prod })
          broadcastChange('products', 'UPDATE', { recordId: prodId, orgId: updated.org_id, updatedBy: actor })
          broadcastChange('inventory_items', 'UPDATE', { recordId: prodId, orgId: updated.org_id, updatedBy: actor })

          return res.json({ item: productToInventoryItem(updated) })
        }

        assertValidUuid(id, isMaterial ? 'material' : 'inventory item')
        const { data: existing, error: findErr } = await sb.from(tableName).select('*').eq('id', id).maybeSingle()
        if (findErr) throw findErr
        if (!existing) return res.status(404).json({ error: 'Item not found.' })
        assertOrgAccess(req.user, existing.org_id)

        const stock = Number(existing.stock) + Number(quantity)
        const status = computeInventoryStatus(stock, existing.reorder)
        const { data, error } = await sb
          .from(tableName)
          .update({ stock, status, audited: formatShortDate(), updated_by: actor })
          .eq('id', id)
          .select()
          .single()
        if (error) throw error

        await logActivity(null, actor, 'Restock', `Restocked ${data.name} (+${quantity})`, '#22c55e')
        await pushChangeToOrgDb({ tableName, action: 'UPDATE', row: data, oldRow: existing })
        broadcastChange(tableName, 'UPDATE', { recordId: id, orgId: data.org_id, updatedBy: actor })

        res.json({ item: mapper(data) })
      } catch (err) {
        next(err)
      }
    },

    async remove(req, res, next) {
      try {
        const sb = ensureSupabase()
        const { id } = req.params
        if (String(id).startsWith('prod-')) {
          return res.status(400).json({ error: 'Catalog products should be deleted from the Products page.' })
        }
        assertValidUuid(id, isMaterial ? 'material' : 'inventory item')
        const { data: existing, error: findErr } = await sb.from(tableName).select('*').eq('id', id).maybeSingle()
        if (findErr) throw findErr
        if (!existing) return res.status(404).json({ error: 'Item not found.' })
        assertOrgAccess(req.user, existing.org_id)

        const actor = actorName(req.user)
        await sb.from(tableName).update({ updated_by: actor }).eq('id', id)
        const { error } = await sb.from(tableName).delete().eq('id', id)
        if (error) throw error

        if (existing.image) await deleteStorageFileByUrl(existing.image)
        await logActivity(null, actor, isMaterial ? 'Delete Material' : 'Delete Inventory', `Removed ${existing.name}`, '#ef4444')
        await pushChangeToOrgDb({ tableName, action: 'DELETE', oldRow: existing })
        broadcastChange(tableName, 'DELETE', { recordId: id, orgId: existing.org_id, updatedBy: actor })

        res.json({ ok: true })
      } catch (err) {
        next(err)
      }
    },
  }
}

export const inventoryController = makeInventoryHandlers('inventory_items', mapInventory, 'units', 'INV')
export const materialsController = makeInventoryHandlers('raw_materials', mapMaterial, 'packs', 'MAT')
