import { useEffect, useRef, useState } from 'react'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, RadialBarChart, RadialBar, PolarAngleAxis } from 'recharts'
import { StatusBadge, OrgBadge, ReportIcon, ProductThumb, peso, pesoAxis, netSales, parseLocalDate, productImage } from '../utils.jsx'
import ReportPreview, { buildReport, downloadCSV } from '../ReportPreview.jsx'
import { ORG_HEX } from './OrgSection.jsx'
import { PageHeader, KpiCard, Segmented, CardHead, Icon } from '../ui.jsx'
import { formatDate, formatDateTime, useAppSettings } from '../settings.js'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthKey = (d) => `${d.getFullYear()}-${d.getMonth()}`
const tip = { borderRadius: 12, border: '1px solid var(--border)', fontSize: 12, boxShadow: '0 8px 24px rgba(51,44,46,0.08)' }
const pct = (a, b) => (b ? Math.round(((a - b) / b) * 1000) / 10 : 0)
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
const MODES = [['day', 'Daily'], ['month', 'Monthly'], ['quarter', 'Quarterly'], ['year', 'Yearly']]
const UNIT = { day: 'day', month: 'month', quarter: 'quarter', year: 'year' }

// Period helpers. A period is { mode, year, month, day } — quarter derives from month.
const startOf = (p) => p.mode === 'day' ? new Date(p.year, p.month, p.day) : p.mode === 'month' ? new Date(p.year, p.month, 1) : p.mode === 'quarter' ? new Date(p.year, Math.floor(p.month / 3) * 3, 1) : new Date(p.year, 0, 1)
const shift = (p, n) => {
  const d = startOf(p)
  if (p.mode === 'day') d.setDate(d.getDate() + n)
  else if (p.mode === 'month') d.setMonth(d.getMonth() + n)
  else if (p.mode === 'quarter') d.setMonth(d.getMonth() + 3 * n)
  else d.setFullYear(d.getFullYear() + n)
  return { mode: p.mode, year: d.getFullYear(), month: d.getMonth(), day: d.getDate() }
}
const inPeriod = (date, p) => { const d = parseLocalDate(date); return Boolean(d && d >= startOf(p) && d < startOf(shift(p, 1))) }
const periodLabel = (p) => p.mode === 'day' ? `${MONTHS[p.month]} ${p.day}, ${p.year}` : p.mode === 'month' ? `${FULL_MONTHS[p.month]} ${p.year}` : p.mode === 'quarter' ? `Q${Math.floor(p.month / 3) + 1} ${p.year}` : `${p.year}`

function PeriodPicker({ value, onChange, txDates }) {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState(value.mode)
  const [cursor, setCursor] = useState({ year: value.year, month: value.month })
  const ref = useRef(null)
  const now = new Date()
  const days = new Set(txDates.map(d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`))
  const months = new Set(txDates.map(monthKey))
  const quarters = new Set(txDates.map(d => `${d.getFullYear()}-${Math.floor(d.getMonth() / 3)}`))
  const years = new Set(txDates.map(d => d.getFullYear()))
  const yearStart = Math.floor(cursor.year / 12) * 12

  useEffect(() => {
    if (!open) return
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const pick = (p) => { onChange({ ...p, mode }); setOpen(false) }
  const step = (n) => {
    if (mode === 'day') { const d = new Date(cursor.year, cursor.month + n, 1); setCursor({ year: d.getFullYear(), month: d.getMonth() }) }
    else setCursor({ ...cursor, year: cursor.year + n * (mode === 'year' ? 12 : 1) })
  }
  const nextDisabled = mode === 'day' ? (cursor.year > now.getFullYear() || (cursor.year === now.getFullYear() && cursor.month >= now.getMonth()))
    : mode === 'year' ? yearStart + 12 > now.getFullYear() : cursor.year >= now.getFullYear()
  const title = mode === 'day' ? `${FULL_MONTHS[cursor.month]} ${cursor.year}` : mode === 'year' ? `${yearStart} – ${yearStart + 11}` : `${cursor.year}`

  const Cell = ({ label, sub, selected, disabled, dot, onClick }) => (
    <button type="button" disabled={disabled} onClick={onClick}
      className="relative rounded-lg py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed"
      style={{ background: selected ? 'var(--primary)' : 'transparent', color: selected ? '#fff' : disabled ? '#d6c3c9' : 'var(--text)' }}>
      {label}{sub && <span className="block" style={{ fontSize: 10, opacity: 0.7 }}>{sub}</span>}
      {dot && !selected && <span className="absolute left-1/2 -translate-x-1/2 rounded-full" style={{ bottom: 3, width: 4, height: 4, background: 'var(--primary)' }} />}
    </button>
  )

  const first = new Date(cursor.year, cursor.month, 1).getDay()
  const dim = new Date(cursor.year, cursor.month + 1, 0).getDate()

  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => { setMode(value.mode); setCursor({ year: value.year, month: value.month }); setOpen(!open) }}
        className="flex items-center gap-2 rounded-xl px-4 py-2 text-sm"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
        aria-haspopup="dialog" aria-expanded={open}>
        <Icon name="calendar" size={15} color="var(--primary)" />
        <span className="text-xs font-semibold rounded-md px-1.5 py-0.5" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}>{MODES.find(m => m[0] === value.mode)[1]}</span>
        <span className="font-semibold">{periodLabel(value)}</span>
      </button>
      {open && (
        <div className="period-popover dropdown-anim card absolute right-0 mt-2 z-20" style={{ width: 'min(300px, calc(100vw - 32px))', padding: 14 }} role="dialog" aria-label="Choose reporting period">
          <div className="mb-3 flex justify-center"><Segmented options={MODES} value={mode} onChange={setMode} /></div>
          <div className="flex items-center justify-between mb-2">
            <button type="button" aria-label="Previous" onClick={() => step(-1)} className="px-2 text-lg" style={{ color: 'var(--text-muted)' }}>‹</button>
            <span className="font-bold text-sm">{title}</span>
            <button type="button" aria-label="Next" disabled={nextDisabled} onClick={() => step(1)} className="px-2 text-lg disabled:opacity-30" style={{ color: 'var(--text-muted)' }}>›</button>
          </div>

          {mode === 'day' && <>
            <div className="grid grid-cols-7 gap-0.5 mb-1">{WEEKDAYS.map(w => <span key={w} className="text-center text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>{w}</span>)}</div>
            <div className="grid grid-cols-7 gap-0.5">
              {Array.from({ length: first }, (_, i) => <span key={`b${i}`} />)}
              {Array.from({ length: dim }, (_, i) => i + 1).map(d => (
                <Cell key={d} label={d} disabled={new Date(cursor.year, cursor.month, d) > now}
                  selected={value.mode === 'day' && value.year === cursor.year && value.month === cursor.month && value.day === d}
                  dot={days.has(`${cursor.year}-${cursor.month}-${d}`)} onClick={() => pick({ year: cursor.year, month: cursor.month, day: d })} />
              ))}
            </div>
          </>}
          {mode === 'month' && (
            <div className="grid grid-cols-3 gap-1.5">
              {MONTHS.map((m, i) => (
                <Cell key={m} label={m} disabled={new Date(cursor.year, i, 1) > now} selected={value.mode === 'month' && value.year === cursor.year && value.month === i}
                  dot={months.has(`${cursor.year}-${i}`)} onClick={() => pick({ year: cursor.year, month: i, day: 1 })} />
              ))}
            </div>
          )}
          {mode === 'quarter' && (
            <div className="grid grid-cols-2 gap-1.5">
              {[0, 1, 2, 3].map(q => (
                <Cell key={q} label={`Q${q + 1}`} sub={`${MONTHS[q * 3]} – ${MONTHS[q * 3 + 2]}`} disabled={new Date(cursor.year, q * 3, 1) > now}
                  selected={value.mode === 'quarter' && value.year === cursor.year && Math.floor(value.month / 3) === q}
                  dot={quarters.has(`${cursor.year}-${q}`)} onClick={() => pick({ year: cursor.year, month: q * 3, day: 1 })} />
              ))}
            </div>
          )}
          {mode === 'year' && (
            <div className="grid grid-cols-3 gap-1.5">
              {Array.from({ length: 12 }, (_, i) => yearStart + i).map(y => (
                <Cell key={y} label={y} disabled={y > now.getFullYear()} selected={value.mode === 'year' && value.year === y}
                  dot={years.has(y)} onClick={() => pick({ year: y, month: 0, day: 1 })} />
              ))}
            </div>
          )}
          <p className="text-xs mt-3" style={{ color: 'var(--text-muted)' }}>Dots mark periods with recorded sales.</p>
        </div>
      )}
    </div>
  )
}

export default function Reports({ orgs, transactions, products, inventory, customers = [], toast }) {
  const settings = useAppSettings()
  const [preview, setPreview] = useState(null)
  const [scope, setScope] = useState('All')
  const data = { orgs, transactions, products, inventory, customers }

  const txDates = transactions.map(t => parseLocalDate(t.date)).filter(Boolean)
  const latest = txDates.length ? new Date(Math.max(...txDates.map(d => d.getTime()))) : new Date()
  const [period, setPeriod] = useState({ mode: 'month', year: latest.getFullYear(), month: latest.getMonth(), day: latest.getDate() })
  const userPickedPeriodRef = useRef(false)

  useEffect(() => {
    if (userPickedPeriodRef.current || !transactions.length) return
    const dates = transactions.map(t => parseLocalDate(t.date)).filter(Boolean)
    if (!dates.length) return
    const maxDate = new Date(Math.max(...dates.map(d => d.getTime())))
    setPeriod({ mode: 'month', year: maxDate.getFullYear(), month: maxDate.getMonth(), day: maxDate.getDate() })
  }, [transactions])
  const label = periodLabel(period)
  const prevPeriod = shift(period, -1)
  const note = `vs last ${UNIT[period.mode]}`
  const scopeName = scope === 'All' ? 'All Organizations' : scope

  const inScope = transactions.filter(t => scope === 'All' || t.org === scope)
  const cur = inScope.filter(t => inPeriod(t.date, period))
  const prev = inScope.filter(t => inPeriod(t.date, prevPeriod))
  const paid = (l) => l.filter(t => t.status === 'Success')
  const sum = (l, k = 'amount') => l.reduce((s, t) => s + t[k], 0)
  const avg = (l) => (paid(l).length ? sum(paid(l)) / paid(l).length : 0)

  // Sales overview: break the selected period into smaller buckets
  const buckets = (() => {
    const s0 = startOf(period)
    if (period.mode === 'year') return MONTHS.map((m, i) => ({ label: m, p: { mode: 'month', year: period.year, month: i, day: 1 } }))
    if (period.mode === 'quarter') return [0, 1, 2].map(i => ({ label: MONTHS[s0.getMonth() + i], p: { mode: 'month', year: period.year, month: s0.getMonth() + i, day: 1 } }))
    if (period.mode === 'month') return Array.from({ length: new Date(period.year, period.month + 1, 0).getDate() }, (_, i) => ({ label: `${i + 1}`, p: { mode: 'day', year: period.year, month: period.month, day: i + 1 } }))
    return Array.from({ length: 7 }, (_, i) => { const p = shift({ ...period, mode: 'day' }, i - 6); return { label: `${MONTHS[p.month]} ${p.day}`, p } })
  })()
  const overviewData = buckets.map(b => {
    const l = inScope.filter(t => inPeriod(t.date, b.p))
    return { label: b.label, Gross: sum(l), Paid: sum(paid(l)) }
  })
  const overviewSub = { year: `Monthly breakdown of ${label}`, quarter: `Monthly breakdown of ${label}`, month: `Daily breakdown of ${label}`, day: `Last 7 days ending ${label}` }[period.mode]

  // Product statistic: units sold per organization in the selected period
  const scopedOrgs = scope === 'All' ? orgs : orgs.filter(o => o.name === scope)
  const orgUnits = scopedOrgs.map(o => {
    const u = sum(paid(inScope.filter(t => t.org === o.name && inPeriod(t.date, period))), 'items')
    const pu = sum(paid(inScope.filter(t => t.org === o.name && inPeriod(t.date, prevPeriod))), 'items')
    return { name: o.name, value: u, change: pct(u, pu), fill: ORG_HEX[o.color] || 'var(--primary)' }
  })
  const totalUnits = orgUnits.reduce((s, o) => s + o.value, 0)
  const ringMax = Math.max(1, ...orgUnits.map(o => o.value)) * 1.15

  // Customer growth: distinct buyers per organization within the period
  const periodTx = inScope.filter(t => inPeriod(t.date, period))
  const buyers = scopedOrgs.map(o => ({ name: o.name, color: ORG_HEX[o.color] || 'var(--primary)', count: new Set(periodTx.filter(t => t.org === o.name).map(t => t.customer)).size }))
  const totalBuyers = new Set(periodTx.map(t => t.customer)).size
  const maxBuyers = Math.max(1, ...buyers.map(b => b.count))

  const generate = (title) => setPreview({ title, scope: scopeName, period: label, ...buildReport(title, scope === 'All' ? 'All Organizations' : scope, data, (d) => inPeriod(d, period)) })
  const exportCSV = (key, label) => {
    const inOrgScope = (org) => scope === 'All' || org === scope
    let cols = []
    let rows = []

    if (key === 'products') {
      const list = products.filter(p => inOrgScope(p.org))
      cols = ['Product ID', 'Name', 'Organization', 'Category', 'Retail Price', 'Cost', 'Stock', 'Min Stock', 'Status']
      rows = list.map(p => [p.sku, p.name, p.org, p.category, p.retail, p.cost, p.stock, p.minStock ?? 10, p.status])
    } else if (key === 'customers') {
      const list = scope === 'All' ? customers : customers.filter(c => (c.orgs || []).includes(scope))
      cols = ['Customer ID', 'Name', 'Email', 'Phone', 'Organizations', 'Total Orders', 'Total Spent', 'Last Order']
      rows = list.map(c => [`CUS-${String(customers.indexOf(c) + 1).padStart(3, '0')}`, c.name, c.email || '', c.phone || '', (c.orgs || []).join('; '), c.orders ?? 0, c.total ?? 0, formatDate(c.last, settings)])
    } else if (key === 'transactions') {
      const list = transactions.filter(t => inOrgScope(t.org))
      cols = ['Invoice ID', 'Date', 'Customer', 'Organization', 'Division', 'Products', 'Line Items', 'Qty', 'Subtotal', 'Tax Rate (%)', 'Tax Amount', 'Total Amount', 'Payment Method', 'Status']
      rows = list.map(t => [
        t.id,
        formatDate(t.date, settings),
        t.customer,
        t.org,
        t.division || '',
        t.product || '',
        (t.lineItems || []).map(li => `${li.name} x${li.qty}`).join('; '),
        t.items ?? 0,
        t.subtotal ?? 0,
        t.taxRate ?? 12,
        t.taxAmount ?? 0,
        t.amount ?? 0,
        t.payment || '',
        t.status,
      ])
    } else if (key === 'inventory') {
      const list = inventory.filter(i => inOrgScope(i.org))
      cols = ['Item ID', 'Name', 'Organization', 'Category', 'Stock', 'Min Stock', 'Unit', 'Status', 'Last Updated']
      rows = list.map(i => [i.sku, i.name, i.org, i.category, i.stock, i.reorder ?? 10, i.unit || 'units', i.status, formatDateTime(i.updatedAt || i.audited, settings)])
    }

    if (!rows.length) { toast({ msg: `No ${key} to export.`, type: 'error' }); return }
    downloadCSV(`minilikha-${key}.csv`, cols, rows)
    toast({ msg: `${label} downloaded.`, type: 'success' })
  }
  const imgFor = (t) => productImage(products, t.product, t.org)

  return (
    <div>
      <PageHeader eyebrow="Business Intelligence" title="Sales Report" sub={`Performance for ${scopeName} · ${label}`}>
        <select className="pill-select" style={{ padding: '8px 12px', fontSize: 13 }} value={scope} onChange={e => setScope(e.target.value)} aria-label="Organization">
          <option value="All">All Organizations</option>
          {orgs.map(o => <option key={o.id}>{o.name}</option>)}
        </select>
        <PeriodPicker value={period} onChange={(next) => { userPickedPeriodRef.current = true; setPeriod(next) }} txDates={txDates} />
      </PageHeader>

      <div className="grid grid-cols-4 gap-4 mb-4 stagger">
        <KpiCard note={note} icon="revenue" label="Total Sales" value={peso(netSales(cur, orgs))} trend={`${Math.abs(pct(netSales(cur, orgs), netSales(prev, orgs)))}%`} up={netSales(cur, orgs) >= netSales(prev, orgs)} />
        <KpiCard note={note} icon="orders" label="Total Orders" value={cur.length} trend={`${Math.abs(pct(cur.length, prev.length))}%`} up={cur.length >= prev.length} />
        <KpiCard note={note} icon="box" label="Total Sold Products" value={`${sum(paid(cur), 'items')} units`} trend={`${Math.abs(pct(sum(paid(cur), 'items'), sum(paid(prev), 'items')))}%`} up={sum(paid(cur), 'items') >= sum(paid(prev), 'items')} />
        <KpiCard note={note} icon="trend" label="Average Order" value={peso(avg(cur))} trend={`${Math.abs(pct(avg(cur), avg(prev)))}%`} up={avg(cur) >= avg(prev)} />
      </div>

      <div className="grid grid-cols-3 gap-4 mb-4">
        <div className="card col-span-2">
          <CardHead title="Sales Overview" sub={overviewSub}>
            <span className="flex items-center gap-3 text-xs mr-2" style={{ color: 'var(--text-muted)' }}>
              <span className="flex items-center gap-1.5"><span style={{ width: 8, height: 8, borderRadius: 2, background: 'var(--primary-dark)' }} />Gross</span>
              <span className="flex items-center gap-1.5"><span style={{ width: 8, height: 8, borderRadius: 2, background: 'var(--primary-soft)' }} />Paid</span>
            </span>
          </CardHead>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={overviewData} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} barGap={4} barCategoryGap={buckets.length > 12 ? '20%' : '30%'}>
              <CartesianGrid stroke="var(--track)" vertical={false} strokeDasharray="5 5" />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={56} tickFormatter={v => pesoAxis(v)} />
              <Tooltip cursor={{ fill: 'var(--tint)' }} contentStyle={tip} formatter={(v, n) => [peso(v), n]} />
              <Bar dataKey="Gross" fill="var(--primary-dark)" radius={[6, 6, 0, 0]} maxBarSize={14} animationDuration={700} />
              <Bar dataKey="Paid" fill="var(--primary-soft)" radius={[6, 6, 0, 0]} maxBarSize={14} animationDuration={700} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="card">
          <CardHead title="Product Statistic" sub={`Units sold · ${label}`} />
          <div className="flex flex-wrap items-center gap-3">
            <div style={{ width: 150, height: 150, flexShrink: 0 }}>
              <ResponsiveContainer width="100%" height="100%">
                <RadialBarChart data={orgUnits} innerRadius="38%" outerRadius="100%" startAngle={90} endAngle={-270} barSize={11}>
                  <PolarAngleAxis type="number" domain={[0, ringMax]} tick={false} />
                  <RadialBar dataKey="value" background={{ fill: 'var(--track)' }} cornerRadius={8} animationDuration={800} />
                </RadialBarChart>
              </ResponsiveContainer>
            </div>
            <div>
              <div className="font-extrabold" style={{ fontSize: 28, letterSpacing: '-0.02em' }}>{totalUnits.toLocaleString()}</div>
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>Product sales</div>
            </div>
          </div>
          <div className="mt-3">
            {orgUnits.map(o => (
              <div key={o.name} className="flex items-center gap-2 py-1.5 text-xs">
                <span style={{ width: 10, height: 10, borderRadius: 3, background: o.fill }} />
                <span className="flex-1 font-medium">{o.name}</span>
                <span className="font-semibold">{o.value}</span>
                <span className="font-semibold rounded-md px-1.5" style={{ background: o.change >= 0 ? '#dcfce7' : '#fee2e2', color: o.change >= 0 ? '#16a34a' : '#dc2626' }}>{o.change >= 0 ? '+' : ''}{o.change}%</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4 mb-4">
        <div className="card col-span-2">
          <CardHead title="Recent Orders" sub={`${cur.length} order${cur.length === 1 ? '' : 's'} in ${label}`} />
          <div style={{ maxHeight: 330, overflow: 'auto' }}>
            <table className="table-soft">
              <thead><tr><th>Order No.</th><th>Product</th><th>Organization</th><th>Date</th><th>Price</th><th>Status</th></tr></thead>
              <tbody>
                {cur.map(t => (
                  <tr key={t.id}>
                    <td className="font-mono text-xs" style={{ color: 'var(--primary)', fontWeight: 600 }}>#{t.id.replace('TXN-', '')}</td>
                    <td>
                      <div className="flex items-center gap-2.5">
                        <ProductThumb src={imgFor(t)} name={t.product || ''} size={36} />
                        <div><div className="text-sm font-medium">{t.product}</div><div className="text-xs" style={{ color: 'var(--text-muted)' }}>{t.items} item{t.items > 1 ? 's' : ''} · {t.customer}</div></div>
                      </div>
                    </td>
                    <td><OrgBadge name={t.org} /></td>
                    <td className="text-xs whitespace-nowrap">{formatDate(t.date, settings)}</td>
                    <td className="font-semibold">{peso(t.amount)}</td>
                    <td><StatusBadge s={t.status} /></td>
                  </tr>
                ))}
                {cur.length === 0 && <tr><td colSpan={6} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>No orders in {label}.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <CardHead title="Customer Growth" sub={`Unique buyers · ${label}`} />
          <div className="relative mx-auto" style={{ width: 210, height: 150 }}>
            <div className="absolute flex flex-col items-center justify-center rounded-full text-white font-bold" style={{ width: 104, height: 104, left: 74, top: 4, background: 'var(--primary-dark)' }}>
              <span style={{ fontSize: 22 }}>{totalBuyers}</span><span style={{ fontSize: 10, opacity: 0.85 }}>total</span>
            </div>
            {buyers.map((b, i) => {
              const size = 44 + (b.count / maxBuyers) * 22
              const spots = [{ left: 20, top: 10 }, { left: 34, top: 74 }, { left: 140, top: 90 }, { left: 150, top: 18 }, { left: 6, top: 104 }]
              const pos = spots[i % spots.length]
              return <div key={b.name} className="absolute flex items-center justify-center rounded-full text-white text-sm font-bold" title={b.name}
                style={{ ...pos, width: size, height: size, background: b.color, border: '3px solid var(--surface)', boxShadow: '0 6px 14px rgba(51,44,46,0.12)' }}>{b.count}</div>
            })}
          </div>
          <div className="mt-3">
            {buyers.map(b => (
              <div key={b.name} className="mb-2.5">
                <div className="flex justify-between text-xs mb-1"><span className="font-medium">{b.name}</span><span style={{ color: 'var(--text-muted)' }}>{b.count} buyers</span></div>
                <div style={{ height: 6, borderRadius: 99, background: 'var(--track)', overflow: 'hidden' }}>
                  <div className="bar-fill" style={{ width: `${(b.count / maxBuyers) * 100}%`, height: '100%', borderRadius: 99, background: b.color }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card">
        <CardHead title="Reports & Exports" sub={`Generate printable reports for ${scopeName}, or download raw data`} />
        <div className="grid grid-cols-4 gap-3 mb-4 reports-export-grid">
          {[
            { title: 'Sales Performance Report', type: 'sales' },
            { title: 'Inventory Health Report', type: 'inventory' },
            { title: 'Customer Analytics Report', type: 'customers' },
            { title: 'Financial Summary Report', type: 'finance' },
          ].map(r => (
            <button key={r.title} onClick={() => generate(r.title)} className="olap-op min-w-0 text-left" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <span className="kpi-icon flex-shrink-0" style={{ width: 36, height: 36, borderRadius: 11 }}><ReportIcon type={r.type} /></span>
              <span className="min-w-0"><span className="block text-sm font-semibold">{r.title}</span><span className="block text-xs" style={{ color: 'var(--text-muted)' }}>Preview & download</span></span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {[['products', 'Products CSV'], ['customers', 'Customers CSV'], ['transactions', 'Transactions CSV'], ['inventory', 'Inventory CSV']].map(([k, l]) => (
            <button key={k} className="chip" onClick={() => exportCSV(k, l)}><Icon name="download" size={13} /> {l}</button>
          ))}
        </div>
      </div>

      {preview && <ReportPreview report={preview} orgs={orgs} onClose={() => setPreview(null)} toast={toast} />}
    </div>
  )
}
