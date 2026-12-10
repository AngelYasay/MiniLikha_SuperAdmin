import { ensureSupabase, fetchAllRows } from '../lib/supabase.js'
import { getUserOrgIds, isSuperAdmin } from '../middleware/auth.js'
import { mapInventory, mapOrg, mapProduct, mapTransaction } from '../utils/mappers.js'

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export async function getReportTransactions(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { from, to, orgId } = req.query
    if ((from && !validDate(from)) || (to && !validDate(to))) {
      return res.status(400).json({ error: 'Date filters must use YYYY-MM-DD.' })
    }
    if (from && to && from >= to) {
      return res.status(400).json({ error: '`to` must be later than `from`; the end date is exclusive.' })
    }

    const allowed = !isSuperAdmin(req.user) ? [...getUserOrgIds(req.user)] : null
    if (allowed && allowed.length === 0) return res.json({ transactions: [] })
    const data = await fetchAllRows(() => {
      let query = sb
        .from('transactions')
        .select('*, transaction_items(*)')
        .order('tx_date', { ascending: false })
        .order('created_at', { ascending: false })
      if (allowed) query = query.in('org_id', allowed)
      if (orgId) {
        if (allowed && !allowed.includes(String(orgId))) return query.eq('org_id', '__unauthorized_org__')
        query = query.eq('org_id', orgId)
      }
      if (from) query = query.gte('tx_date', from)
      if (to) query = query.lt('tx_date', to)
      return query
    })
    res.json({ transactions: data.map(row => mapTransaction(row, row.transaction_items || [])) })
  } catch (err) {
    next(err)
  }
}

export async function getReportsSummary(req, res, next) {
  try {
    const sb = ensureSupabase()
    const { from, to, org } = req.query
    const allowed = !isSuperAdmin(req.user) ? [...getUserOrgIds(req.user)] : null

    const [orgRows, txRows, prodRows, invRows] = await Promise.all([
      fetchAllRows(() => {
        let q = sb.from('organizations').select('*')
        if (allowed && allowed.length) q = q.in('id', allowed)
        return q
      }),
      fetchAllRows(() => {
        let q = sb.from('transactions').select('*, transaction_items(*)').order('created_at', { ascending: false })
        if (allowed && allowed.length) q = q.in('org_id', allowed)
        return q
      }),
      fetchAllRows(() => {
        let q = sb.from('products').select('*')
        if (allowed && allowed.length) q = q.in('org_id', allowed)
        return q
      }),
      fetchAllRows(() => {
        let q = sb.from('inventory_items').select('*')
        if (allowed && allowed.length) q = q.in('org_id', allowed)
        return q
      }),
    ])

    const mappedOrgs = (orgRows || []).map(mapOrg)
    const mappedTx = (txRows || []).map(r => mapTransaction(r, r.transaction_items || []))
    const mappedProds = (prodRows || []).map(mapProduct)
    const mappedInv = (invRows || []).map(mapInventory)

    const scopedTx = mappedTx.filter(t => {
      if (org && org !== 'All' && t.org !== org) return false
      if (from && t.date < from) return false
      if (to && t.date > to) return false
      return true
    })

    const byOrg = mappedOrgs.map(o => {
      const oTx = scopedTx.filter(t => t.org === o.name && t.status === 'Success')
      const parsedTax = parseFloat(o.tax)
      const rate = Number.isNaN(parsedTax) ? 12 : parsedTax
      const net = oTx.reduce((s, t) => s + t.amount / (1 + rate / 100), 0)
      return {
        organization: o.name,
        orders: oTx.length,
        grossSales: oTx.reduce((s, t) => s + t.amount, 0),
        netSales: Math.round(net * 100) / 100,
      }
    })

    const productCounts = {}
    for (const tx of scopedTx.filter(t => t.status === 'Success')) {
      for (const li of tx.lineItems || []) {
        productCounts[li.name] = (productCounts[li.name] || 0) + li.qty
      }
    }
    const topProducts = Object.entries(productCounts)
      .map(([name, unitsSold]) => ({ name, unitsSold }))
      .sort((a, b) => b.unitsSold - a.unitsSold)
      .slice(0, 10)

    const lowStock = [
      ...mappedProds.filter(p => p.status !== 'In Stock').map(p => ({ type: 'product', ...p })),
      ...mappedInv.filter(i => i.status !== 'Sufficient').map(i => ({ type: 'inventory', ...i })),
    ]

    res.json({
      totalsByOrg: byOrg,
      topProducts,
      lowStock,
      transactionCount: scopedTx.length,
    })
  } catch (err) {
    next(err)
  }
}
