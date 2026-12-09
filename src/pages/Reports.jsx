import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ResponsiveContainer,
  RadialBarChart,
  RadialBar,
  PolarAngleAxis,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from 'recharts'
import { StatusBadge, OrgBadge, ReportIcon, ProductThumb, peso, pesoAxis, netSales, parseLocalDate, productImage } from '../utils.jsx'
import ReportPreview, { buildReport } from '../ReportPreview.jsx'
import { ORG_HEX } from './OrgSection.jsx'
import { PageHeader, CardHead, Icon, KpiCard, Segmented } from '../ui.jsx'
import { formatDate, useAppSettings } from '../settings.js'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthKey = (d) => `${d.getFullYear()}-${d.getMonth()}`
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
const MODES = [['day', 'Daily'], ['month', 'Monthly'], ['quarter', 'Quarterly'], ['year', 'Yearly']]
const MODE_LABELS = { day: 'Day', month: 'Month', quarter: 'Quarter', year: 'Year' }

function formatPeriodLabel(period) {
  if (!period) return 'All Time'
  if (period.mode === 'day') return `${MONTHS[period.month]} ${period.day}, ${period.year}`
  if (period.mode === 'month') return `${FULL_MONTHS[period.month]} ${period.year}`
  if (period.mode === 'quarter') return `Q${Math.floor(period.month / 3) + 1} ${period.year}`
  return `${period.year}`
}

function isTxInPeriod(tx, period) {
  if (!period) return true
  const d = parseLocalDate(tx.date)
  if (!d) return false
  if (d.getFullYear() !== period.year) return false
  if (period.mode === 'year') return true
  if (period.mode === 'quarter') {
    return Math.floor(d.getMonth() / 3) === Math.floor(period.month / 3)
  }
  if (d.getMonth() !== period.month) return false
  return period.mode === 'month' || d.getDate() === period.day
}

function PeriodPicker({ value, activeLabel, hasTimeFilter, onChange, onResetPeriod, txDates }) {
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
  const nextDisabled = mode === 'day'
    ? (cursor.year > now.getFullYear() || (cursor.year === now.getFullYear() && cursor.month >= now.getMonth()))
    : mode === 'year' ? yearStart + 12 > now.getFullYear() : cursor.year >= now.getFullYear()
  const title = mode === 'day' ? `${FULL_MONTHS[cursor.month]} ${cursor.year}` : mode === 'year' ? `${yearStart} – ${yearStart + 11}` : `${cursor.year}`

  const PickerCell = ({ label, sub, selected, disabled, dot, onClick }) => (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="relative rounded-lg py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed"
      style={{ background: selected ? 'var(--primary)' : 'transparent', color: selected ? '#fff' : disabled ? '#d6c3c9' : 'var(--text)' }}
    >
      {label}{sub && <span className="block" style={{ fontSize: 10, opacity: 0.7 }}>{sub}</span>}
      {dot && !selected && <span className="absolute left-1/2 -translate-x-1/2 rounded-full" style={{ bottom: 3, width: 4, height: 4, background: 'var(--primary)' }} />}
    </button>
  )

  const first = new Date(cursor.year, cursor.month, 1).getDay()
  const dim = new Date(cursor.year, cursor.month + 1, 0).getDate()

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => { setMode(value.mode); setCursor({ year: value.year, month: value.month }); setOpen(!open) }}
        className="flex items-center gap-2 rounded-xl px-4 py-2 text-sm"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Icon name="calendar" size={15} color="var(--primary)" />
        <span className="text-xs font-semibold rounded-md px-1.5 py-0.5" style={{ background: 'var(--primary-light)', color: 'var(--primary)' }}>
          {hasTimeFilter ? (MODE_LABELS[value.mode] || 'Period') : 'Period'}
        </span>
        <span className="font-semibold">{activeLabel}</span>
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
                <PickerCell
                  key={d}
                  label={d}
                  disabled={new Date(cursor.year, cursor.month, d) > now}
                  selected={hasTimeFilter && value.mode === 'day' && value.year === cursor.year && value.month === cursor.month && value.day === d}
                  dot={days.has(`${cursor.year}-${cursor.month}-${d}`)}
                  onClick={() => pick({ year: cursor.year, month: cursor.month, day: d })}
                />
              ))}
            </div>
          </>}
          {mode === 'month' && (
            <div className="grid grid-cols-3 gap-1.5">
              {MONTHS.map((m, i) => (
                <PickerCell
                  key={m}
                  label={m}
                  disabled={new Date(cursor.year, i, 1) > now}
                  selected={hasTimeFilter && value.mode === 'month' && value.year === cursor.year && value.month === i}
                  dot={months.has(`${cursor.year}-${i}`)}
                  onClick={() => pick({ year: cursor.year, month: i, day: 1 })}
                />
              ))}
            </div>
          )}
          {mode === 'quarter' && (
            <div className="grid grid-cols-2 gap-1.5">
              {[0, 1, 2, 3].map(q => (
                <PickerCell
                  key={q}
                  label={`Q${q + 1}`}
                  sub={`${MONTHS[q * 3]} – ${MONTHS[q * 3 + 2]}`}
                  disabled={new Date(cursor.year, q * 3, 1) > now}
                  selected={hasTimeFilter && value.mode === 'quarter' && value.year === cursor.year && Math.floor(value.month / 3) === q}
                  dot={quarters.has(`${cursor.year}-${q}`)}
                  onClick={() => pick({ year: cursor.year, month: q * 3, day: 1 })}
                />
              ))}
            </div>
          )}
          {mode === 'year' && (
            <div className="grid grid-cols-3 gap-1.5">
              {Array.from({ length: 12 }, (_, i) => yearStart + i).map(y => (
                <PickerCell
                  key={y}
                  label={y}
                  disabled={y > now.getFullYear()}
                  selected={hasTimeFilter && value.mode === 'year' && value.year === y}
                  dot={years.has(y)}
                  onClick={() => pick({ year: y, month: 0, day: 1 })}
                />
              ))}
            </div>
          )}
          <div className="flex items-center justify-between gap-2 mt-3">
            <p className="text-xs" style={{ color: 'var(--text-muted)', margin: 0 }}>Dots mark sales.</p>
            {hasTimeFilter && (
              <button
                type="button"
                className="btn-ghost"
                style={{ padding: '3px 8px', fontSize: 11 }}
                onClick={() => { onResetPeriod(); setOpen(false) }}
              >
                All time
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function ChartTooltip({ active, payload }) {
  if (!active || !payload?.length) return null
  const row = payload[0]?.payload
  if (!row) return null
  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, padding: '8px 12px', boxShadow: '0 8px 24px rgba(15,23,42,0.1)', fontSize: 12 }}>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>{row.label}</div>
      <div>Net Sales: <strong>{peso(row.net_sales)}</strong></div>
      <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>{row.orders} orders · {row.units} units</div>
    </div>
  )
}

export default function Reports({ orgs, transactions, products, inventory, customers = [], toast }) {
  const settings = useAppSettings()
  const [orgScope, setOrgScope] = useState('All')
  const [period, setPeriod] = useState(null)
  const [previewTitle, setPreviewTitle] = useState(null)

  const txDates = useMemo(() => transactions.map(t => parseLocalDate(t.date)).filter(Boolean), [transactions])
  const latest = useMemo(
    () => (txDates.length ? new Date(Math.max(...txDates.map(d => d.getTime()))) : new Date()),
    [txDates]
  )

  const pickerValue = period || {
    mode: 'month',
    year: latest.getFullYear(),
    month: latest.getMonth(),
    day: latest.getDate(),
  }
  const hasTimeFilter = Boolean(period)
  const label = formatPeriodLabel(period)
  const scopeName = orgScope === 'All' ? 'All Organizations' : orgScope

  const scopedOrgs = useMemo(
    () => (orgScope === 'All' ? orgs : orgs.filter(o => o.name === orgScope)),
    [orgs, orgScope]
  )

  const filteredTx = useMemo(
    () => transactions.filter(t => (orgScope === 'All' || t.org === orgScope) && isTxInPeriod(t, period)),
    [transactions, orgScope, period]
  )

  const summary = useMemo(() => {
    const paidTx = filteredTx.filter(t => t.status === 'Success')
    const grossSales = paidTx.reduce((s, t) => s + Number(t.amount || 0), 0)
    const netSalesTotal = Math.round(netSales(filteredTx, orgs) * 100) / 100
    const totalOrders = filteredTx.length
    const totalUnits = filteredTx
      .filter(t => t.status !== 'Failed')
      .reduce((s, t) => s + Number(t.items || 0), 0)
    const avgOrder = paidTx.length ? Math.round((netSalesTotal / paidTx.length) * 100) / 100 : 0
    return {
      grossSales,
      net_sales: netSalesTotal,
      orders: totalOrders,
      units: totalUnits,
      avg_order: avgOrder,
    }
  }, [filteredTx, orgs])

  const useDailyBuckets = period?.mode === 'month' || period?.mode === 'day'
  const chartSeries = useMemo(() => {
    const buckets = new Map()
    for (const tx of filteredTx) {
      const d = parseLocalDate(tx.date)
      if (!d) continue
      const y = d.getFullYear()
      const m = String(d.getMonth() + 1).padStart(2, '0')
      const day = String(d.getDate()).padStart(2, '0')
      const key = useDailyBuckets ? `${y}-${m}-${day}` : `${y}-${m}`
      const bucketLabel = useDailyBuckets
        ? `${MONTHS[d.getMonth()]} ${d.getDate()}`
        : `${MONTHS[d.getMonth()]} ${y}`
      if (!buckets.has(key)) {
        buckets.set(key, { key, label: bucketLabel, txs: [], orders: 0, units: 0 })
      }
      const b = buckets.get(key)
      b.txs.push(tx)
      b.orders += 1
      if (tx.status !== 'Failed') {
        b.units += Number(tx.items || 0)
      }
    }
    return [...buckets.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map(b => ({
        key: b.key,
        label: b.label,
        net_sales: Math.round(netSales(b.txs, orgs) * 100) / 100,
        orders: b.orders,
        units: b.units,
      }))
  }, [filteredTx, useDailyBuckets, orgs])

  const orgUnits = useMemo(() => scopedOrgs.map(o => ({
    name: o.name,
    value: filteredTx
      .filter(t => t.org === o.name && t.status !== 'Failed')
      .reduce((s, t) => s + Number(t.items || 0), 0),
    fill: ORG_HEX[o.color] || 'var(--primary)',
  })), [scopedOrgs, filteredTx])

  const totalUnits = orgUnits.reduce((s, o) => s + o.value, 0)
  const ringMax = Math.max(1, ...orgUnits.map(o => o.value)) * 1.15

  const buyers = useMemo(() => {
    const map = new Map()
    for (const tx of filteredTx) {
      if (!map.has(tx.org)) map.set(tx.org, new Set())
      const buyerKey = tx.customerId ? String(tx.customerId) : String(tx.customer || '').trim().toLowerCase()
      if (buyerKey) map.get(tx.org).add(buyerKey)
    }
    return scopedOrgs.map(o => ({
      name: o.name,
      color: ORG_HEX[o.color] || 'var(--primary)',
      count: map.get(o.name)?.size || 0,
    }))
  }, [scopedOrgs, filteredTx])

  const totalBuyers = useMemo(() => {
    const all = new Set()
    for (const tx of filteredTx) {
      const buyerKey = tx.customerId ? String(tx.customerId) : String(tx.customer || '').trim().toLowerCase()
      if (buyerKey) all.add(buyerKey)
    }
    return all.size
  }, [filteredTx])
  const maxBuyers = Math.max(1, ...buyers.map(b => b.count))

  const preview = useMemo(() => {
    if (!previewTitle) return null
    const baseData = {
      orgs: scopedOrgs,
      transactions: filteredTx,
      products: orgScope === 'All' ? products : products.filter(p => p.org === orgScope),
      inventory: orgScope === 'All' ? inventory : inventory.filter(i => i.org === orgScope),
      customers: orgScope === 'All'
        ? customers
        : customers.filter(c => (c.orgs || []).includes(orgScope)),
    }
    const built = buildReport(previewTitle, scopeName, baseData)
    return {
      title: previewTitle,
      scope: scopeName,
      period: label,
      ...built,
    }
  }, [previewTitle, scopedOrgs, filteredTx, orgScope, products, inventory, customers, scopeName, label])

  const imgFor = (t) => productImage(products, t.product, t.org)
  const displayRecentOrders = filteredTx.slice(0, 25)

  return (
    <div>
      <PageHeader
        eyebrow="Business Intelligence"
        title="Sales Report & Analytics"
        sub={`Sales, inventory, and customer overview for ${scopeName} · ${label}`}
      >
        <select
          className="pill-select"
          style={{ padding: '8px 12px', fontSize: 13 }}
          value={orgScope}
          onChange={e => setOrgScope(e.target.value)}
          aria-label="Organization scope"
        >
          <option value="All">All Organizations</option>
          {orgs.map(o => <option key={o.id} value={o.name}>{o.name}</option>)}
        </select>
        <PeriodPicker
          value={pickerValue}
          activeLabel={label}
          hasTimeFilter={hasTimeFilter}
          onChange={setPeriod}
          onResetPeriod={() => setPeriod(null)}
          txDates={txDates}
        />
      </PageHeader>

      <div className="grid grid-cols-4 gap-3 mb-4 stagger">
        {[
          { title: 'Sales Performance Report', type: 'sales' },
          { title: 'Inventory Health Report', type: 'inventory' },
          { title: 'Customer Analytics Report', type: 'customers' },
          { title: 'Financial Summary Report', type: 'finance' },
        ].map(report => (
          <button
            key={report.title}
            onClick={() => setPreviewTitle(report.title)}
            className="report-action-card min-w-0 text-left"
            aria-pressed={previewTitle === report.title}
            aria-controls={previewTitle ? 'report-preview' : undefined}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: '8px 10px' }}
          >
            <span className="kpi-icon flex-shrink-0" style={{ width: 30, height: 30, borderRadius: 9 }}><ReportIcon type={report.type} /></span>
            <span className="min-w-0">
              <span className="block text-xs font-semibold">{report.title}</span>
              <span className="block" style={{ color: 'var(--text-muted)', fontSize: 11 }}>Preview &amp; download</span>
            </span>
          </button>
        ))}
      </div>

      {preview && <ReportPreview report={preview} orgs={orgs} onClose={() => setPreviewTitle(null)} toast={toast} />}

      {!preview && (
        <>
          <div className="grid grid-cols-4 gap-3 mb-4 stagger" aria-label="Sales Summary Metrics">
            <KpiCard
              icon="revenue"
              label="Net Sales"
              value={peso(summary.net_sales)}
              featured
              trend={`Gross ${peso(summary.grossSales)}`}
              note="After org tax"
            />
            <KpiCard
              icon="orders"
              label="Orders"
              value={summary.orders.toLocaleString('en-PH')}
              trend={label}
              note="Total transactions"
            />
            <KpiCard
              icon="box"
              label="Units Sold"
              value={summary.units.toLocaleString('en-PH')}
              trend={`${chartSeries.length} periods`}
              note="Total quantity"
            />
            <KpiCard
              icon="trend"
              label="Avg Order Value"
              value={peso(summary.avg_order)}
              trend="Net Sales"
              note="Per successful order"
            />
          </div>

          <div className="card mb-4">
            <CardHead
              title="Sales Overview"
              sub={`Net Sales by ${useDailyBuckets ? 'Day' : 'Month'} · ${label}`}
            >
              <span className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
                Grand Total: <strong style={{ color: 'var(--text)' }}>{peso(summary.net_sales)}</strong>
              </span>
            </CardHead>

            {chartSeries.length === 0 ? (
              <div className="text-center text-sm py-7" style={{ color: 'var(--text-muted)' }}>
                No sales data for this period selection.
              </div>
            ) : (
              <div style={{ width: '100%', height: 240, minWidth: 0 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartSeries}
                    margin={{ top: 10, right: 14, left: 6, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tickFormatter={v => pesoAxis(v)}
                      tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                      axisLine={false}
                      tickLine={false}
                      width={64}
                    />
                    <Tooltip
                      cursor={{ fill: 'var(--tint)' }}
                      content={<ChartTooltip />}
                    />
                    <Bar dataKey="net_sales" radius={[8, 8, 0, 0]}>
                      {chartSeries.map((entry, idx) => (
                        <Cell
                          key={entry.key || idx}
                          fill="var(--primary)"
                          fillOpacity={0.85}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="card mb-4" style={{ overflow: 'visible' }}>
            <CardHead title="Recent Orders" sub={`${filteredTx.length} matching records`} />
            <div style={{ overflowX: 'auto' }}>
              <table className="table-soft" style={{ width: '100%', minWidth: 980 }}>
                <thead>
                  <tr><th>Order No.</th><th>Product</th><th>Organization</th><th>Date</th><th>Price</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {displayRecentOrders.map((t, idx) => (
                    <tr key={t.uuid || t.id || idx}>
                      <td className="font-mono text-xs" style={{ color: 'var(--primary)', fontWeight: 600 }}>#{t.id}</td>
                      <td>
                        <div className="flex items-center gap-2.5">
                          <ProductThumb src={imgFor(t)} name={t.product || ''} size={36} />
                          <div>
                            <div className="text-sm font-medium">{t.product}</div>
                            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                              {t.items} unit{t.items > 1 ? 's' : ''} · {t.customer}{t.division ? ` · ${t.division}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td><OrgBadge name={t.org} /></td>
                      <td className="text-xs whitespace-nowrap">{formatDate(t.date, settings)}</td>
                      <td className="font-semibold">{peso(t.amount)}</td>
                      <td><StatusBadge s={t.status} /></td>
                    </tr>
                  ))}
                  {displayRecentOrders.length === 0 && (
                    <tr><td colSpan={6} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>No orders match {label}.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4 mb-4 items-stretch">
            <div className="card col-span-2 flex flex-col">
              <CardHead title="Product Statistic" sub={`Units ordered · ${label}`} />
              <div className="grid grid-cols-2 gap-4 flex-1 items-center">
                <div className="flex items-center justify-center gap-3 min-w-0">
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
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}>Total units</div>
                  </div>
                </div>
                <div className="min-w-0">
                  {orgUnits.map(o => (
                    <div key={o.name} className="flex items-center gap-2 py-1.5 text-xs">
                      <span style={{ width: 10, height: 10, borderRadius: 3, background: o.fill, flexShrink: 0 }} />
                      <span className="flex-1 font-medium min-w-0">{o.name}</span>
                      <span className="font-semibold">{o.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="card flex flex-col">
              <CardHead title="Customer Growth" sub={`Unique buyers · ${label}`} />
              <div className="relative mx-auto flex-shrink-0" style={{ width: 240, height: 190, maxWidth: '100%' }}>
                <div className="absolute flex flex-col items-center justify-center rounded-full text-white font-bold" style={{ width: 104, height: 104, left: 68, top: 4, background: 'var(--primary-dark)' }}>
                  <span style={{ fontSize: 22 }}>{totalBuyers}</span><span style={{ fontSize: 10, opacity: 0.85 }}>total</span>
                </div>
                {buyers.map((b, i) => {
                  const size = 44 + (b.count / maxBuyers) * 22
                  const spots = [{ left: 20, top: 10 }, { left: 34, top: 74 }, { left: 140, top: 90 }, { left: 150, top: 18 }, { left: 6, top: 104 }]
                  const pos = spots[i % spots.length]
                  return (
                    <div
                      key={b.name}
                      className="absolute flex items-center justify-center rounded-full text-white text-sm font-bold"
                      title={b.name}
                      style={{ ...pos, width: size, height: size, background: b.color, border: '3px solid var(--surface)', boxShadow: '0 6px 14px rgba(51,44,46,0.12)' }}
                    >
                      {b.count}
                    </div>
                  )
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
        </>
      )}
    </div>
  )
}
