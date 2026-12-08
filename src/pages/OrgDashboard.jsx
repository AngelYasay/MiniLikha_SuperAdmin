import { AreaChart, Area, BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts'
import { peso, pesoAxis, StatusBadge, ProductThumb, productImage, netSales, parseLocalDate } from '../utils.jsx'
import { formatDate, useAppSettings } from '../settings.js'

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
// Each org gets its own palette, and each graph within it its own colors
const PALETTES = {
  bead: { trend: '#E63976', channels: ['#E63976', '#F59BB8', '#9B5DE5', 'var(--border)'], stock: ['#C2185B', '#EC407A', '#F48FB1', '#AD1457'] },
  crochet: { trend: '#16A34A', channels: ['#16A34A', '#84CC16', '#14B8A6', '#BBF7D0'], stock: ['#0D9488', '#2DD4BF', '#5EEAD4', '#0F766E'] },
  clay: { trend: '#3B82F6', channels: ['#3B82F6', '#93C5FD', '#F97316', '#FCD34D'], stock: ['#7C3AED', '#A78BFA', '#6366F1', '#C4B5FD'] },
}
const tip = { contentStyle: { borderRadius: 10, border: '1px solid var(--border)', fontSize: 12, boxShadow: 'var(--shadow)' } }

export default function OrgDashboard({ orgName, orgs, products, transactions, inventory, customers = [], setPage, setOrgDash, openProducts }) {
  const settings = useAppSettings()
  const org = orgs.find(o => o.name === orgName)
  const orgTx = transactions.filter(t => t.org === orgName)
  const orgProducts = products.filter(p => p.org === orgName)
  const orgInv = inventory.filter(i => i.org === orgName)
  const lowStock = orgInv.filter(i => i.status !== 'Sufficient' && i.status !== 'In Stock')
  // Last 6 months of sales from this org's real transactions
  const dated = orgTx.map(t => ({ ...t, d: parseLocalDate(t.date) })).filter(t => t.d)
  const latest = dated.length ? new Date(Math.max(...dated.map(t => t.d))) : new Date()
  const trend = Array.from({ length: 6 }, (_, k) => {
    const d = new Date(latest.getFullYear(), latest.getMonth() - 5 + k, 1)
    const tx = dated.filter(t => t.d.getFullYear() === d.getFullYear() && t.d.getMonth() === d.getMonth())
    return { month: MONTH_NAMES[d.getMonth()], sales: netSales(tx, orgs), orders: tx.length }
  })
  const productNames = new Map(orgProducts.map(p => [String(p.name || '').trim().toLowerCase(), p.name]))
  const salesByProduct = new Map()
  for (const tx of orgTx) {
    if (tx.status !== 'Success') continue
    for (const item of tx.lineItems || []) {
      const key = String(item.name || '').trim().toLowerCase()
      if (!key || !productNames.has(key)) continue
      salesByProduct.set(key, (salesByProduct.get(key) || 0) + item.qty)
    }
  }
  const hasSuccessfulLineItems = orgTx.some(tx => tx.status === 'Success' && tx.lineItems?.length)
  const usedShortLabels = new Set()
  const salesData = [...salesByProduct.entries()]
    .map(([key, unitsSold]) => ({ id: key, name: productNames.get(key), unitsSold }))
    .sort((a, b) => b.unitsSold - a.unitsSold || a.name.localeCompare(b.name))
    .slice(0, 12)
    .map((product, i) => {
      const base = product.name.split(' ').slice(0, 2).join(' ')
      let short = base
      if (usedShortLabels.has(short)) {
        const initials = product.name.split(' ').slice(2).map(w => w[0]).join('')
        short = `${base} ${initials || i + 1}`.trim()
        let suffix = 2
        while (usedShortLabels.has(short)) short = `${base} ${suffix++}`
      }
      usedShortLabels.add(short)
      return {
        ...product,
        short,
      }
    })
  const monthSales = trend[5].sales
  const salesGrowth = trend[4].sales ? Math.round(((monthSales - trend[4].sales) / trend[4].sales) * 100) : 0
  const totalOrders = orgTx.length
  const newOrders = trend[5].orders
  const lowProducts = orgProducts.filter(p => p.status !== 'In Stock')
  const extraLowInv = lowStock.filter(i => i.source !== 'product')
  const lowAll = [...lowProducts.map(p => ({ id: 'p' + p.id, name: p.name, stock: p.stock, status: p.status, image: p.image })), ...extraLowInv.map(i => ({ id: 'i' + i.id, name: i.name, stock: i.stock, status: i.status, image: i.image }))].sort((a, b) => a.stock - b.stock)
  const catOverview = [...new Set(orgProducts.map(p => p.category))].map(c => {
    const ps = orgProducts.filter(p => p.category === c)
    return { name: c, count: ps.length, units: ps.reduce((t, p) => t + p.stock, 0), low: ps.filter(p => p.status !== 'In Stock').length }
  })
  const maxCatUnits = Math.max(1, ...catOverview.map(c => c.units))
  const inStock = orgProducts.filter(p => p.stock > 0)
  const orgSeed = [...String(org?.id || orgName || '')].reduce((h, ch, idx) => h + ch.charCodeAt(0) * (idx + 1), 0)
  const featured = inStock.length ? inStock[(Math.floor(Date.now() / 86400000) + orgSeed) % inStock.length] : null
  const ofTheDay = { bead: 'Bead', crochet: 'Crochet', clay: 'Clay' }[org?.color] || 'Product'
  const ranking = customers.filter(c => (c.orgs || []).includes(orgName)).sort((a, b) => b.total - a.total).slice(0, 5)
  const pal = PALETTES[org?.color] || PALETTES.bead
  const color = org?.color === 'bead' ? '#e63976' : org?.color === 'crochet' ? '#22c55e' : '#3b82f6'

  return (
    <div>
      <div key={orgName} className="org-hero mb-5" style={{ animation: 'fade-in 0.4s ease both' }}>
        {org?.cover && <img src={org.cover} alt={`${orgName} background`} />}
        <div className="org-hero-body flex flex-wrap items-end justify-between gap-3" style={{ padding: '22px 26px', minHeight: 190 }}>
          <div>
            <button onClick={() => setPage('organizations')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'rgba(255,255,255,0.8)', fontSize: 13, padding: 0, marginBottom: 10 }}>
              ← All Organizations
            </button>
            <h1 className="font-bold" style={{ fontSize: 28, lineHeight: 1.1 }}>{orgName}</h1>
            <p className="text-sm" style={{ opacity: 0.85, maxWidth: 420, marginTop: 4 }}>{org?.desc || 'Retail organization management console'}</p>
          </div>
          <div className="flex flex-wrap gap-1.5 p-1 max-w-full" style={{ background: 'rgba(255,255,255,0.15)', borderRadius: 12, backdropFilter: 'blur(8px)', border: '1px solid rgba(255,255,255,0.25)' }}>
            {orgs.map(o => (
              <button key={o.id} onClick={() => setOrgDash(o.name)}
                style={{ padding: '6px 14px', borderRadius: 9, fontSize: 13, fontWeight: 500, cursor: 'pointer', border: 'none', transition: 'all 0.2s',
                  background: o.name === orgName ? '#fff' : 'transparent',
                  color: o.name === orgName ? color : '#fff' }}>
                {o.name}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div key={orgName + "-stats"} className="grid grid-cols-4 gap-4 mb-5 stagger page-enter">
        {[
          { label: 'MONTHLY SALES', value: peso(monthSales), sub: `${salesGrowth >= 0 ? '▲' : '▼'} ${Math.abs(salesGrowth)}% vs last month`, up: salesGrowth >= 0 },
          { label: 'TOTAL ORDERS', value: totalOrders.toLocaleString(), sub: `+${newOrders} orders this month`, up: true },
          { label: 'TOTAL PRODUCTS', go: () => openProducts(orgName), value: orgProducts.length, sub: `${orgProducts.filter(p => p.status === 'In Stock').length} in stock` },
          { label: 'LOW STOCK ALERTS', value: lowAll.length, sub: 'items need reorder', down: lowAll.length > 0 },
        ].map(s => (
          <div key={s.label} className="stat-card" onClick={s.go} style={{ cursor: s.go ? 'pointer' : undefined }}>
            <div className="text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>{s.label}</div>
            <div className="text-xl font-bold mb-1">{s.value}</div>
            <div className="text-xs" style={{ color: s.up ? '#16a34a' : s.down ? '#d97706' : s.go ? 'var(--primary)' : 'var(--text-muted)', fontWeight: s.up || s.down ? 600 : undefined }}>{s.sub}{s.go && <span className="whitespace-nowrap"> · View →</span>}</div>
          </div>
        ))}
      </div>

      <div key={orgName + '-charts'} className="grid gap-4 mb-4 page-enter">
        <div className="card">
          <div className="flex justify-between items-center mb-2">
            <div className="font-semibold text-sm">Monthly Sales Trend</div>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Last 6 months</span>
          </div>
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={trend} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
              <defs>
                <linearGradient id="revFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={pal.trend} stopOpacity={0.3} /><stop offset="100%" stopColor={pal.trend} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--track)" vertical={false} />
              <XAxis dataKey="month" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={56} tickFormatter={v => pesoAxis(v)} />
              <Tooltip {...tip} formatter={v => [peso(v), 'Sales']} />
              <Area type="monotone" dataKey="sales" stroke={pal.trend} strokeWidth={2.5} fill="url(#revFill)" animationDuration={900} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div key={orgName + '-stock'} className="card mb-4 page-enter">
        <div className="font-semibold text-sm mb-2">Top-Selling Products · top 12</div>
        {salesData.length ? (
          <ResponsiveContainer width="100%" height={230}>
            <BarChart data={salesData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--track)" vertical={false} />
              <XAxis dataKey="short" interval={0} angle={-30} textAnchor="end" height={56} tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
              <YAxis label={{ value: 'Units Sold', angle: -90, position: 'insideLeft', fill: 'var(--text-muted)', fontSize: 11 }} tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={56} />
              <Tooltip {...tip} cursor={{ fill: '#FFF0F4' }} formatter={v => [`${v} units`, 'Units Sold']} labelFormatter={l => salesData.find(d => d.short === l)?.name || l} />
              <Bar dataKey="unitsSold" radius={[6, 6, 0, 0]} animationDuration={900}>
                {salesData.map((d, i) => <Cell key={d.id} fill={pal.stock[i % pal.stock.length]} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex items-center justify-center text-sm" style={{ height: 230, color: 'var(--text-muted)' }}>
            {hasSuccessfulLineItems ? 'No matching product sales' : 'No sales yet'}
          </div>
        )}
      </div>

      <div key={orgName + '-row1'} className="grid grid-cols-3 gap-4 mb-4 page-enter">
        <div className="card">
          <div className="flex justify-between items-center mb-3">
            <div className="font-semibold text-sm">Inventory Overview</div>
            <button className="text-xs" style={{ color: 'var(--primary)' }} onClick={() => setPage('inventory')}>Open →</button>
          </div>
          {catOverview.map(c => (
            <div key={c.name} className="mb-3">
              <div className="flex justify-between text-xs mb-1">
                <span className="font-medium">{c.name}</span>
                <span style={{ color: 'var(--text-muted)' }}>{c.units} units · {c.count} items</span>
              </div>
              <div style={{ height: 7, borderRadius: 99, background: 'var(--track)', overflow: 'hidden' }}>
                <div className="bar-fill" style={{ width: `${(c.units / maxCatUnits) * 100}%`, height: '100%', borderRadius: 99, background: pal.trend }} />
              </div>
              {c.low > 0 && <div className="text-xs mt-1" style={{ color: '#d97706' }}>{c.low} low</div>}
            </div>
          ))}
        </div>

        <div className="card" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="flex justify-between items-center mb-3">
            <div className="font-semibold text-sm">{ofTheDay} of the Day</div>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{formatDate(new Date(), settings)}</span>
          </div>
          {featured ? <>
            <div style={{ position: 'relative', borderRadius: 12, overflow: 'hidden', aspectRatio: '16 / 10', background: '#FFF0F4' }}>
              {featured.image && <img src={featured.image.replace('w=160&h=160', 'w=600&h=380')} alt={featured.name} onError={e => { e.currentTarget.style.display = 'none' }} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
              <span style={{ position: 'absolute', top: 10, left: 10, background: '#fff', borderRadius: 99, padding: '3px 10px', fontSize: 11, fontWeight: 700, color: pal.trend }}>★ Featured</span>
            </div>
            <div className="mt-3 font-semibold text-sm">{featured.name}</div>
            <div className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{featured.category}</div>
            <div className="flex justify-between items-end mt-auto pt-3">
              <div className="text-lg font-bold" style={{ color: pal.trend }}>{peso(featured.retail)}</div>
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>{featured.stock} in stock</div>
            </div>
          </> : <p className="text-sm text-center py-8" style={{ color: 'var(--text-muted)' }}>No products in stock.</p>}
        </div>

        <div className="card">
          <div className="font-semibold text-sm mb-3">Low Stock Alerts</div>
          {lowAll.length === 0
            ? <p style={{ fontSize: 13, color: '#16a34a', padding: '12px 0' }}>All items are well-stocked.</p>
            : lowAll.slice(0, 6).map(i => (
                <div key={i.id} className="flex items-center justify-between py-2" style={{ borderBottom: '1px solid var(--border)' }}>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ProductThumb src={i.image || productImage(products, i.name, orgName)} name={i.name} size={32} />
                    <div className="min-w-0">
                    <div className="text-xs font-medium truncate">{i.name}</div>
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}>{i.stock} left</div>
                    </div>
                  </div>
                  <StatusBadge s={i.status} />
                </div>
              ))}
        </div>
      </div>

      <div key={orgName + '-row2'} className="grid grid-cols-2 gap-4 mb-4 page-enter">
        <div className="card">
          <div className="flex justify-between items-center mb-3">
            <div className="font-semibold text-sm">Recent Orders</div>
            <button className="text-xs" style={{ color: 'var(--primary)' }} onClick={() => setPage('transactions')}>View All →</button>
          </div>
          <table>
            <thead><tr><th>SALES ID</th><th>PRODUCT</th><th>CUSTOMER</th><th>AMOUNT</th><th>STATUS</th></tr></thead>
            <tbody>
              {orgTx.slice(0, 5).map(t => (
                <tr key={t.id}>
                  <td className="text-xs font-mono">{t.id}</td>
                  <td><div className="flex items-center gap-2"><ProductThumb src={productImage(products, t.product, t.org)} name={t.product} size={32} /><span className="text-xs font-medium">{t.product}</span></div></td>
                  <td className="text-xs">{t.customer}</td>
                  <td className="text-sm font-medium">{peso(t.amount)}</td>
                  <td><StatusBadge s={t.status} /></td>
                </tr>
              ))}
              {orgTx.length === 0 && <tr><td colSpan={5} style={{ textAlign: 'center', padding: 16, color: 'var(--text-muted)', fontSize: 13 }}>No orders yet.</td></tr>}
            </tbody>
          </table>
        </div>

        <div className="card">
          <div className="flex justify-between items-center mb-3">
            <div className="font-semibold text-sm">Customer Ranking</div>
            <button className="text-xs" style={{ color: 'var(--primary)' }} onClick={() => setPage('customers')}>View All →</button>
          </div>
          {ranking.map((c, i) => (
            <div key={c.id} className="flex items-center gap-3 py-2" style={{ borderBottom: '1px solid var(--border)' }}>
              <div className="flex items-center justify-center text-xs font-bold" style={{ width: 26, height: 26, borderRadius: 99, flexShrink: 0, background: i === 0 ? pal.trend : '#FFF0F4', color: i === 0 ? '#fff' : pal.trend }}>{i + 1}</div>
              <div className="flex-1 min-w-0">
                <div className="text-xs font-medium truncate">{c.name}</div>
                <div className="text-xs" style={{ color: 'var(--text-muted)' }}>{c.orders} orders</div>
              </div>
              <div className="text-xs font-semibold">{peso(c.total)}</div>
            </div>
          ))}
          {ranking.length === 0 && <p className="text-sm text-center py-4" style={{ color: 'var(--text-muted)' }}>No customers yet for this organization.</p>}
        </div>
      </div>

    </div>
  )
}
