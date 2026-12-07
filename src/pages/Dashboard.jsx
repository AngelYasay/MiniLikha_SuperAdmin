import { useState } from 'react'
import { LineChart, Line, Legend, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts'
import { OrgBadge, StatusBadge, ProductThumb, productImage, peso, pesoAxis, netSales, parseLocalDate } from '../utils.jsx'
import { ORG_HEX } from './OrgSection.jsx'
import { PageHeader, KpiCard, Segmented, CardHead, Icon } from '../ui.jsx'
import { formatDate, useAppSettings } from '../settings.js'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const tip = { borderRadius: 12, border: '1px solid var(--border)', fontSize: 12, boxShadow: '0 8px 24px rgba(51,44,46,0.08)' }
const ALL_COLOR = '#3d1a24'

export default function Dashboard({ setPage, orgs: allOrgs, products: allProducts, transactions: allTx, inventory: allInventory, customers: allCustomers = [] }) {
  const settings = useAppSettings()
  const [metric, setMetric] = useState('sales')
  const [range, setRange] = useState('6M')
  const [orgFilter, setOrgFilter] = useState('All')

  // Organization filter scopes every section of the dashboard
  const inOrg = (name) => orgFilter === 'All' || name === orgFilter
  const orgs = allOrgs.filter(o => inOrg(o.name))
  const products = allProducts.filter(p => inOrg(p.org))
  const transactions = allTx.filter(t => inOrg(t.org))
  const inventory = allInventory.filter(i => inOrg(i.org))
  const customers = allCustomers.filter(c => orgFilter === 'All' || (c.orgs || []).includes(orgFilter))

  // Monthly series built from the live transaction ledger: one value per org plus an all-org total
  const dated = allTx.map(t => ({ ...t, d: parseLocalDate(t.date) })).filter(t => t.d)
  const latest = dated.length ? new Date(Math.max(...dated.map(t => t.d))) : new Date()
  const value = (tx, key) => key === 'sales' ? netSales(tx, allOrgs) : tx.length
  const monthBuckets = (count) => Array.from({ length: count }, (_, k) => {
    const d = new Date(latest.getFullYear(), latest.getMonth() - (count - 1) + k, 1)
    const tx = dated.filter(t => t.d.getFullYear() === d.getFullYear() && t.d.getMonth() === d.getMonth())
    const scoped = tx.filter(t => inOrg(t.org))
    const row = { month: MONTHS[d.getMonth()], sales: value(scoped, 'sales'), orders: value(scoped, 'orders'), all: value(tx, metric) }
    allOrgs.forEach(o => { row[`org_${o.id}`] = value(tx.filter(t => t.org === o.name), metric) })
    return row
  })
  const trailing12 = monthBuckets(12)
  const ytdMonths = trailing12.slice(-(latest.getMonth() + 1))
  const series = range === '3M' ? trailing12.slice(-3) : range === '6M' ? trailing12.slice(-6) : ytdMonths
  const cur = trailing12[trailing12.length - 1] || { sales: 0, orders: 0 }
  const prev = trailing12[trailing12.length - 2] || { sales: 0, orders: 0 }
  const delta = (a, b) => (b ? Math.round(((a - b) / b) * 1000) / 10 : 0)

  const totalSales = netSales(transactions, allOrgs)
  const totalOrders = transactions.length
  const lowStock = inventory.filter(i => i.status !== 'Sufficient' && i.status !== 'In Stock')
  const salesShare = orgs.map(o => ({ name: o.name, value: netSales(transactions.filter(t => t.org === o.name), allOrgs), color: ORG_HEX[o.color] || 'var(--primary)' }))

  const pickable = products.filter(p => p.stock > 0)
  const featured = pickable.length ? pickable[Math.floor(Date.now() / 86400000) % pickable.length] : null
  const ranking = [...customers].sort((a, b) => b.total - a.total).slice(0, 5)
  const invByOrg = orgs.map(o => {
    const prods = products.filter(p => p.org === o.name)
    const items = inventory.filter(i => i.org === o.name && i.source !== 'product')
    return { org: o, units: prods.reduce((s, p) => s + p.stock, 0) + items.reduce((s, i) => s + i.stock, 0), low: prods.filter(p => p.status !== 'In Stock').length + items.filter(i => i.status !== 'Sufficient').length }
  })
  const maxUnits = Math.max(1, ...invByOrg.map(r => r.units))
  const today = formatDate(new Date(), settings)

  return (
    <div>
      <PageHeader eyebrow="Welcome Back, Admin!" title="Executive Dashboard" sub="Track sales, stock, and customers across every MiniLikha organization — all in one place.">
        <div className="flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
          <Icon name="calendar" size={16} color="var(--primary)" /> {today}
        </div>
        <select className="pill-select" style={{ padding: '9px 14px', fontSize: 13 }} value={orgFilter} onChange={e => setOrgFilter(e.target.value)} aria-label="Filter by organization">
          <option value="All">All organizations</option>
          {allOrgs.map(o => <option key={o.id}>{o.name}</option>)}
        </select>
      </PageHeader>

      <div className="grid grid-cols-4 gap-4 mb-5 stagger">
        <KpiCard icon="revenue" label="Total Sales" value={peso(totalSales)} trend={`${Math.abs(delta(cur.sales, prev.sales))}%`} up={cur.sales >= prev.sales} />
        <KpiCard icon="orders" label="Total Orders" value={totalOrders.toLocaleString()} trend={`${Math.abs(delta(cur.orders, prev.orders))}%`} up={cur.orders >= prev.orders} />
        <KpiCard icon="box" label="Total Products" value={products.length} trend={`${orgs.length} orgs`} note="across catalogs" />
        <KpiCard icon="alert" label="Low Stock Alerts" value={`${lowStock.length} items`} trend="need reorder" up={false} note="" />
      </div>

      <div className="grid grid-cols-3 gap-4 mb-4">
        <div className="card col-span-2">
          <CardHead title="Sales Performance" sub={`${metric === 'sales' ? 'Sales' : 'Orders placed'} per month by organization, ${latest.getFullYear()}`}>
            <Segmented options={[['sales', 'Sales'], ['orders', 'Orders']]} value={metric} onChange={setMetric} />
            <Segmented options={['3M', '6M', 'YTD']} value={range} onChange={setRange} solid />
          </CardHead>
          <ResponsiveContainer width="100%" height={250}>
            <LineChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--track)" vertical={false} strokeDasharray="4 4" />
              <XAxis dataKey="month" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={56}
                tickFormatter={v => metric === 'sales' ? pesoAxis(v) : v} />
              <Tooltip contentStyle={tip} formatter={(v, name) => [metric === 'sales' ? peso(v) : v, name]} />
              <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
              {orgs.map(o => (
                <Line key={o.id} type="monotone" dataKey={`org_${o.id}`} name={o.name} stroke={ORG_HEX[o.color] || 'var(--primary)'} strokeWidth={2.5}
                  dot={{ r: 3, fill: ORG_HEX[o.color] || 'var(--primary)' }} activeDot={{ r: 5 }} animationDuration={700} />
              ))}
              {orgFilter === 'All' && (
                <Line type="monotone" dataKey="all" name="All Organizations" stroke={ALL_COLOR} strokeWidth={2.5} strokeDasharray="6 4"
                  dot={{ r: 3, fill: ALL_COLOR }} activeDot={{ r: 5 }} animationDuration={700} />
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="card">
          <CardHead title="Sales by Organization" sub="Share of total sales" />
          <div style={{ position: 'relative', height: 170 }}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={totalSales ? salesShare : [{ name: 'No sales yet', value: 1, color: 'var(--track)' }]} dataKey="value" innerRadius={56} outerRadius={80} paddingAngle={totalSales ? 3 : 0} stroke="none" cornerRadius={6}>
                  {(totalSales ? salesShare : [{ name: 'No sales yet', color: 'var(--track)' }]).map(r => <Cell key={r.name} fill={r.color} />)}
                </Pie>
                {totalSales > 0 && <Tooltip contentStyle={tip} formatter={v => peso(v)} />}
              </PieChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none px-2">
              <div className="font-extrabold text-center leading-tight" style={{ fontSize: totalSales >= 100000 ? 12 : 14 }} title={peso(totalSales)}>
                {totalSales >= 1_000_000 ? `₱${(totalSales / 1_000_000).toFixed(2)}M` : peso(totalSales)}
              </div>
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>Total</div>
            </div>
          </div>
          <div className="mt-3">
            {salesShare.map(r => (
              <div key={r.name} className="flex items-center justify-between py-1.5 text-xs">
                <span className="flex items-center gap-2"><span style={{ width: 8, height: 8, borderRadius: 99, background: r.color }} />{r.name}</span>
                <span className="font-semibold">{totalSales ? Math.round((r.value / totalSales) * 100) : 0}%</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4 mb-4">
        <div className="card">
          <CardHead title="Inventory Overview" sub="Units on hand per organization">
            <button className="text-xs font-semibold" style={{ color: 'var(--primary)' }} onClick={() => setPage('inventory')}>Open →</button>
          </CardHead>
          <div className="flex items-end justify-around gap-4" style={{ height: 150 }}>
            {invByOrg.map(r => {
              const hex = ORG_HEX[r.org.color] || '#e63976'
              return (
                <div key={r.org.id} className="flex flex-col items-center gap-2 flex-1 h-full justify-end">
                  <span className="text-xs font-semibold">{r.units.toLocaleString()}</span>
                  <div className="bar-grow w-full" style={{ maxWidth: 46, height: `${Math.max(8, (r.units / maxUnits) * 100)}%`, borderRadius: '10px 10px 4px 4px', background: `linear-gradient(180deg, ${hex}, ${hex}66)` }} />
                </div>
              )
            })}
          </div>
          <div className="flex justify-around gap-4 mt-2">
            {invByOrg.map(r => (
              <div key={r.org.id} className="flex-1 text-center">
                <div className="text-xs font-medium truncate">{r.org.name}</div>
                <div className="text-xs" style={{ color: r.low ? '#d97706' : '#16a34a' }}>{r.low ? `${r.low} to restock` : 'Healthy'}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="card flex flex-col">
          <CardHead title="Product of the Day" sub={formatDate(new Date(), settings)} />
          {featured ? <>
            <div style={{ position: 'relative', borderRadius: 14, overflow: 'hidden', aspectRatio: '16 / 9', background: 'var(--tint)' }}>
              {featured.image && <img src={featured.image.replace('w=160&h=160', 'w=600&h=340')} alt={featured.name} onError={e => { e.currentTarget.style.display = 'none' }} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
              <span style={{ position: 'absolute', top: 10, left: 10, background: '#fff', borderRadius: 99, padding: '3px 10px', fontSize: 11, fontWeight: 700, color: 'var(--primary)' }}>★ Featured</span>
            </div>
            <div className="mt-3 font-semibold text-sm">{featured.name}</div>
            <div className="flex items-center gap-2 mt-1"><OrgBadge name={featured.org} /><span className="text-xs" style={{ color: 'var(--text-muted)' }}>{featured.category}</span></div>
            <div className="flex justify-between items-end mt-auto pt-3">
              <div className="text-lg font-bold" style={{ color: 'var(--primary)' }}>{peso(featured.retail)}</div>
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>{featured.stock} in stock</div>
            </div>
          </> : <p className="text-sm text-center py-8" style={{ color: 'var(--text-muted)' }}>No products in stock.</p>}
        </div>

        <div className="card">
          <CardHead title="Top Customers" sub="Ranked by lifetime spend">
            <button className="text-xs font-semibold" style={{ color: 'var(--primary)' }} onClick={() => setPage('customers')}>View All →</button>
          </CardHead>
          {ranking.map((c, i) => (
            <div key={c.id} className="flex items-center gap-3 py-2">
              <div className="flex items-center justify-center text-xs font-bold" style={{ width: 30, height: 30, borderRadius: 10, flexShrink: 0, background: i === 0 ? 'var(--primary)' : 'var(--primary-light)', color: i === 0 ? '#fff' : 'var(--primary)' }}>{i + 1}</div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium truncate">{c.name}</div>
                <div className="text-xs" style={{ color: 'var(--text-muted)' }}>{c.orders} orders</div>
              </div>
              <div className="text-sm font-semibold">{peso(c.total)}</div>
            </div>
          ))}
          {ranking.length === 0 && <p className="text-sm text-center py-4" style={{ color: 'var(--text-muted)' }}>No customers yet.</p>}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <div className="card col-span-2">
          <CardHead title="Recent Orders" sub={orgFilter === 'All' ? 'Latest transactions across all organizations' : `Latest transactions for ${orgFilter}`}>
            <button className="btn-ghost" style={{ padding: '5px 14px', fontSize: 12 }} onClick={() => setPage('transactions')}>View All</button>
          </CardHead>
          <table className="table-soft">
            <thead><tr><th>#</th><th>Sales ID</th><th>Product</th><th>Organization</th><th>Amount</th><th>Status</th></tr></thead>
            <tbody>
              {transactions.length === 0 && <tr><td colSpan={6} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>No orders yet.</td></tr>}
              {transactions.slice(0, 5).map((tx, i) => (
                <tr key={tx.id}>
                  <td className="text-xs" style={{ color: 'var(--text-muted)' }}>{i + 1}</td>
                  <td className="font-mono text-xs" style={{ color: 'var(--primary)', fontWeight: 600 }}>{tx.id}</td>
                  <td><div className="flex items-center gap-2.5"><ProductThumb src={productImage(products, tx.product, tx.org)} name={tx.product} /><div className="min-w-0"><div className="text-sm font-medium">{tx.product}</div><div className="text-xs" style={{ color: 'var(--text-muted)' }}>{tx.customer}</div></div></div></td>
                  <td><OrgBadge name={tx.org} /></td>
                  <td className="font-semibold">{peso(tx.amount)}</td>
                  <td><StatusBadge s={tx.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <CardHead title="Low Stock Alerts" sub={`${lowStock.length} items below minimum`}>
            <button className="text-xs font-semibold" style={{ color: 'var(--primary)' }} onClick={() => setPage('inventory')}>View All →</button>
          </CardHead>
          {lowStock.slice(0, 5).map(item => (
            <div key={item.id} className="flex items-center gap-3 py-2">
              <div className="kpi-icon" style={{ width: 34, height: 34, borderRadius: 10 }}><Icon name="alert" size={16} /></div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium truncate">{item.name}</div>
                <div className="text-xs" style={{ color: 'var(--text-muted)' }}>{item.org} · {item.stock} left</div>
              </div>
              <StatusBadge s={item.status} />
            </div>
          ))}
          {lowStock.length === 0 && <p className="text-sm text-center py-4" style={{ color: 'var(--text-muted)' }}>All stock levels are healthy.</p>}
        </div>
      </div>
    </div>
  )
}
