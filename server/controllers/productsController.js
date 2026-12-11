import { deleteStorageFileByUrl, ensureSupabase, fetchAllRows, uploadDataUrlIfNeeded } from '../lib/supabase.js'
import { queryCentral } from '../lib/internalDb.js'
import { broadcastChange } from '../lib/realtime.js'
import { fetchOrgProductDetails, pushChangeToOrgDb } from '../lib/orgSync.js'
import { actorName, assertOrgAccess, getUserOrgIds, isSuperAdmin } from '../middleware/auth.js'
import { mapProduct } from '../utils/mappers.js'
import { assertValidUuid, computeProductStatus, logActivity, resolveOrg } from '../utils/helpers.js'

export async function listProducts(req, res, next) {
  try {
    const sb = ensureSupabase()
    const allowed = !isSuperAdmin(req.user) ? [...getUserOrgIds(req.user)] : null
    if (allowed && allowed.length === 0) return res.json({ products: [] })
    const filterOrgId = req.query?.orgId ? String(req.query.orgId).trim() : null
    const data = await queryCentral(
      `SELECT *
         FROM public.products
        WHERE ($1::uuid[] IS NULL OR org_id = ANY($1::uuid[]))
          AND ($2::text IS NULL OR org_id::text = $2)
        ORDER BY created_at DESC`,
      [allowed, filterOrgId]
    )
    res.json({ products: data.map(mapProduct) })
  } catch (err) {
    next(err)
  }
}

export async function getProductDetails(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { id } = req.params
    assertValidUuid(id, 'product')

    const { data: existing, error } = await sb.from('products').select('*').eq('id', id).maybeSingle()
    if (error) throw error
    if (!existing) return res.status(404).json({ error: 'Product not found.' })
    assertOrgAccess(req.user, existing.org_id)

    const orgDetails = await fetchOrgProductDetails(existing)
    res.json({ product: mapProduct(existing), orgDetails })
  } catch (err) {
    next(err)
  }
}

export async function createProduct(req, res, next) {
  try {
    const sb = ensureSupabase()
    const body = req.validated
    const org = await resolveOrg(sb, body.orgId || body.org)
    if (!org) return res.status(400).json({ error: 'Valid organization is required.' })
    assertOrgAccess(req.user, org.id)

    const actor = actorName(req.user)
    const image = await uploadDataUrlIfNeeded(body.image || '', 'products')
    const minStock = body.minStock !== undefined ? Number(body.minStock) : Number(org.threshold || 10)
    const stock = Number(body.stock ?? 0)
    const status = computeProductStatus(stock, minStock)
    const categoryName = (body.category || 'General').trim()

    await sb
      .from('product_categories')
      .upsert({ org_id: org.id, org_name: org.name, name: categoryName, updated_by: actor }, { onConflict: 'org_name,name' })

    const sku = body.sku?.trim() || `${(org.code || 'PRD').split('-')[0].toUpperCase()}-${String(Date.now()).slice(-4)}`

    const { data, error } = await sb
      .from('products')
      .insert({
        sku,
        org_id: org.id,
        org_name: org.name,
        name: body.name.trim(),
        category: categoryName,
        description: body.desc || '',
        retail: Number(body.retail ?? 0),
        cost: Number(body.cost ?? 0),
        stock,
        min_stock: minStock,
        status,
        image: image || '',
        updated_by: actor,
      })
      .select()
      .single()
    if (error) throw error

    await logActivity(null, actor, 'Create Product', `Added ${data.name} (${data.sku})`, '#22c55e')
    await pushChangeToOrgDb({ tableName: 'products', action: 'INSERT', row: data })
    broadcastChange('products', 'INSERT', { recordId: data.id, orgId: data.org_id, updatedBy: actor })
    broadcastChange('product_categories', 'UPDATE', { orgId: org.id, updatedBy: actor })
    broadcastChange('organizations', 'UPDATE', { recordId: org.id, orgId: org.id, updatedBy: actor })

    res.status(201).json({ product: mapProduct(data) })
  } catch (err) {
    next(err)
  }
}

export async function updateProduct(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { id } = req.params
    assertValidUuid(id, 'product')
    const body = req.validated

    const { data: existing, error: findErr } = await sb.from('products').select('*').eq('id', id).maybeSingle()
    if (findErr) throw findErr
    if (!existing) return res.status(404).json({ error: 'Product not found.' })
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

    const actor = actorName(req.user)
    const stock = body.stock !== undefined ? Number(body.stock) : existing.stock
    const minStock = body.minStock !== undefined ? Number(body.minStock) : existing.min_stock
    const status = computeProductStatus(stock, minStock)
    let image = existing.image
    if (body.image !== undefined) {
      const nextImg = await uploadDataUrlIfNeeded(body.image, 'products')
      if (existing.image && existing.image !== nextImg) {
        await deleteStorageFileByUrl(existing.image)
      }
      image = nextImg
    }
    const categoryName = body.category !== undefined ? (body.category.trim() || 'General') : existing.category

    await sb
      .from('product_categories')
      .upsert({ org_id: orgId, org_name: orgName, name: categoryName, updated_by: actor }, { onConflict: 'org_name,name' })

    const { data, error } = await sb
      .from('products')
      .update({
        org_id: orgId,
        org_name: orgName,
        name: body.name !== undefined ? body.name.trim() : existing.name,
        category: categoryName,
        description: body.desc !== undefined ? body.desc : existing.description,
        retail: body.retail !== undefined ? Number(body.retail) : existing.retail,
        cost: body.cost !== undefined ? Number(body.cost) : existing.cost,
        stock,
        min_stock: minStock,
        status,
        image: image || '',
        updated_by: actor,
      })
      .eq('id', id)
      .select()
      .single()
    if (error) throw error

    await logActivity(null, actor, 'Update Product', `Updated ${data.name}`, '#3b82f6')
    await pushChangeToOrgDb({ tableName: 'products', action: 'UPDATE', row: data, oldRow: existing })
    broadcastChange('products', 'UPDATE', { recordId: id, orgId: data.org_id, updatedBy: actor })
    broadcastChange('product_categories', 'UPDATE', { orgId, updatedBy: actor })
    broadcastChange('organizations', 'UPDATE', { recordId: data.org_id, orgId: data.org_id, updatedBy: actor })

    res.json({ product: mapProduct(data) })
  } catch (err) {
    next(err)
  }
}

export async function deleteProduct(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { id } = req.params
    assertValidUuid(id, 'product')
    const { data: existing, error: findErr } = await sb.from('products').select('*').eq('id', id).maybeSingle()
    if (findErr) throw findErr
    if (!existing) return res.status(404).json({ error: 'Product not found.' })
    assertOrgAccess(req.user, existing.org_id)

    const actor = actorName(req.user)
    await sb.from('products').update({ updated_by: actor }).eq('id', id)
    const { error } = await sb.from('products').delete().eq('id', id)
    if (error) throw error

    if (existing.image) await deleteStorageFileByUrl(existing.image)
    await logActivity(null, actor, 'Delete Product', `Deleted ${existing.name}`, '#ef4444')
    await pushChangeToOrgDb({ tableName: 'products', action: 'DELETE', oldRow: existing })
    broadcastChange('products', 'DELETE', { recordId: id, orgId: existing.org_id, updatedBy: actor })
    broadcastChange('organizations', 'UPDATE', { recordId: existing.org_id, orgId: existing.org_id, updatedBy: actor })

    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}

export async function listCategories(req, res, next) {
  try {
    const allowed = !isSuperAdmin(req.user) ? [...getUserOrgIds(req.user)] : null
    if (allowed && allowed.length === 0) return res.json({ categories: {}, items: [] })
    const [data, prodCats] = await Promise.all([
      queryCentral(
        `SELECT *
           FROM public.product_categories
          WHERE ($1::uuid[] IS NULL OR org_id = ANY($1::uuid[]))
          ORDER BY name ASC`,
        [allowed]
      ),
      queryCentral(
        `SELECT DISTINCT org_name, category
           FROM public.products
          WHERE ($1::uuid[] IS NULL OR org_id = ANY($1::uuid[]))
            AND COALESCE(category, '') <> ''`,
        [allowed]
      ),
    ])

    const grouped = {}
    for (const row of [...data, ...prodCats.map(r => ({ org_name: r.org_name, name: r.category }))]) {
      if (!row.org_name || !row.name) continue
      if (!grouped[row.org_name]) grouped[row.org_name] = []
      if (!grouped[row.org_name].includes(row.name)) grouped[row.org_name].push(row.name)
    }

    res.json({ categories: grouped, items: data })
  } catch (err) {
    next(err)
  }
}

export async function createCategory(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { org, orgId, name } = req.validated
    const orgRow = await resolveOrg(sb, orgId || org)
    if (!orgRow) return res.status(400).json({ error: 'Valid organization is required.' })
    assertOrgAccess(req.user, orgRow.id)

    const actor = actorName(req.user)
    const { data, error } = await sb
      .from('product_categories')
      .upsert({ org_id: orgRow.id, org_name: orgRow.name, name: name.trim(), updated_by: actor }, { onConflict: 'org_name,name' })
      .select()
      .single()
    if (error) throw error

    await pushChangeToOrgDb({ tableName: 'product_categories', action: 'INSERT', row: data })
    broadcastChange('product_categories', 'INSERT', { recordId: data.id, orgId: orgRow.id, updatedBy: actor })

    res.status(201).json({ category: { id: data.id, orgId: orgRow.id, org: orgRow.name, name: data.name } })
  } catch (err) {
    next(err)
  }
}

export async function deleteCategory(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { id } = req.params
    assertValidUuid(id, 'category')

    const { data: existing, error: findErr } = await sb.from('product_categories').select('*').eq('id', id).maybeSingle()
    if (findErr) throw findErr
    if (!existing) return res.status(404).json({ error: 'Category not found.' })
    assertOrgAccess(req.user, existing.org_id)

    const actor = actorName(req.user)
    const { error } = await sb.from('product_categories').delete().eq('id', id)
    if (error) throw error

    await pushChangeToOrgDb({ tableName: 'product_categories', action: 'DELETE', oldRow: existing })
    broadcastChange('product_categories', 'DELETE', { recordId: id, orgId: existing.org_id, updatedBy: actor })

    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}
