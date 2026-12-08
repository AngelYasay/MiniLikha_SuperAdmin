import { ensureSupabase, fetchAllRows } from '../lib/supabase.js'
import { getUserOrgIds, isSuperAdmin } from '../middleware/auth.js'
import { mapInventory, mapOrg, mapProduct, mapTransaction } from '../utils/mappers.js'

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
