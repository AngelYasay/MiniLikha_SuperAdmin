import { useEffect, useState } from 'react'
import { OrgBadge, Pagination, Portal, peso, useFocusFlash } from '../utils.jsx'
import { downloadCSV } from '../ReportPreview.jsx'
import { formatDate, useAppSettings } from '../settings.js'

export default function Customers({ customers, orgs, toast, transactions = [], focus, clearFocus }) {
  const settings = useAppSettings()
  const [search, setSearch] = useState('')
  const [filterOrg, setFilterOrg] = useState('All')
  const [viewItem, setViewItem] = useState(null)
  const [page, setPage] = useState(1)
  const PER_PAGE = 30

  useEffect(() => {
    if (focus?.type !== 'customers' || !focus.id) return
    setFilterOrg('All')
    setSearch('')
    setPage(1)
  }, [focus])

  useFocusFlash(focus, 'customers', clearFocus)

  const filtered = customers.filter(c =>
    (filterOrg === 'All' || (c.orgs || []).includes(filterOrg)) &&
    (c.name.toLowerCase().includes(search.toLowerCase()) || (c.email || '').toLowerCase().includes(search.toLowerCase()))
  )
  const pageCount = Math.max(1, Math.ceil(filtered.length / PER_PAGE))
  const curPage = Math.min(page, pageCount)
  const paged = filtered.slice((curPage - 1) * PER_PAGE, curPage * PER_PAGE)

  const handleExport = () => {
    if (!filtered.length) { toast({ msg: 'No customers to export.', type: 'error' }); return }
    downloadCSV(
      'minilikha-customers.csv',
      ['Customer ID', 'Name', 'Email', 'Phone', 'Organizations', 'Total Orders', 'Total Spent', 'Last Order'],
      filtered.map(c => [`CUS-${String(customers.indexOf(c) + 1).padStart(3, '0')}`, c.name, c.email, c.phone, (c.orgs || []).join('; '), c.orders, c.total, formatDate(c.last, settings)])
    )
    toast({ msg: 'Customers CSV downloaded.', type: 'success' })
  }

  const customerTx = viewItem
    ? transactions.filter(t => (t.customer || '').trim().toLowerCase() === (viewItem.name || '').trim().toLowerCase())
    : []

  return (
    <div>
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="page-title">Customer Management</h1>
        </div>
        <div className="flex gap-2">
          <button className="btn-ghost text-xs" onClick={handleExport}>Export CSV</button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 mb-4">
        <select style={{ width: 'auto', padding: '6px 12px', fontSize: 13 }} value={filterOrg} onChange={e => { setFilterOrg(e.target.value); setPage(1) }}>
          <option value="All">Organization: All</option>
          {orgs.map(o => <option key={o.id}>{o.name}</option>)}
        </select>
        <div className="flex-1" />
        <input style={{ width: 'min(240px, 100%)' }} placeholder="Search by name or email..." value={search} onChange={e => { setSearch(e.target.value); setPage(1) }} />
      </div>

      <div className="card">
        <table>
          <thead><tr><th>CUSTOMER ID</th><th>CUSTOMER NAME</th><th>EMAIL</th><th>CONTACT NUMBER</th><th>ORGANIZATIONS</th><th>TOTAL ORDERS</th><th>TOTAL SPENT</th><th>LAST ORDER</th></tr></thead>
          <tbody>
            {paged.map((c) => (
              <tr key={c.id} data-focus-id={`customers:${c.id}`} onClick={() => setViewItem(c)} style={{ cursor: 'pointer' }} title="Click to view customer details & order history">
                <td className="font-mono text-xs whitespace-nowrap" style={{ color: 'var(--primary)', fontWeight: 600 }}>CUS-{String(customers.indexOf(c) + 1).padStart(3, '0')}</td>
                <td className="font-medium text-sm">{c.name}</td>
                <td className="text-xs">{c.email || '—'}</td>
                <td className="text-xs">{c.phone || '—'}</td>
                <td><div className="flex flex-wrap gap-1">{[...new Set(c.orgs || [])].map(o => <OrgBadge key={o} name={o} />)}</div></td>
                <td className="text-sm">{c.orders}</td>
                <td className="text-sm font-medium">{peso(c.total)}</td>
                <td className="text-xs whitespace-nowrap">{formatDate(c.last, settings)}</td>
              </tr>
            ))}
            {filtered.length === 0 && <tr><td colSpan={8} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>No customers found.</td></tr>}
          </tbody>
        </table>
        <Pagination page={curPage} total={filtered.length} perPage={PER_PAGE} onChange={setPage} />
      </div>

      {viewItem && <Portal>
        <div className="modal-overlay" onClick={() => setViewItem(null)}>
          <div className="card" style={{ width: 'min(520px, 94vw)', maxHeight: '88vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="font-bold text-lg">{viewItem.name}</h2>
                <div className="font-mono text-xs" style={{ color: 'var(--primary)' }}>CUS-{String(customers.indexOf(viewItem) + 1).padStart(3, '0')}</div>
              </div>
              <button onClick={() => setViewItem(null)} style={{ fontSize: 20, color: 'var(--text-muted)', background: 'none', border: 'none', cursor: 'pointer' }}>✕</button>
            </div>
            <div className="grid grid-cols-2 gap-3 mb-4 p-3 rounded-xl" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
              <div><div className="text-xs" style={{ color: 'var(--text-muted)' }}>Email</div><div className="text-sm font-medium" style={{ overflowWrap: 'anywhere' }}>{viewItem.email || '—'}</div></div>
              <div><div className="text-xs" style={{ color: 'var(--text-muted)' }}>Phone</div><div className="text-sm font-medium">{viewItem.phone || '—'}</div></div>
              <div><div className="text-xs" style={{ color: 'var(--text-muted)' }}>Total Orders</div><div className="text-sm font-semibold">{viewItem.orders}</div></div>
              <div><div className="text-xs" style={{ color: 'var(--text-muted)' }}>Total Spent</div><div className="text-sm font-semibold">{peso(viewItem.total)}</div></div>
            </div>
            <div className="mb-4">
              <div className="text-xs font-semibold mb-1.5" style={{ color: 'var(--text-muted)' }}>Linked Organizations</div>
              <div className="flex flex-wrap gap-1.5">{(viewItem.orgs || []).length ? viewItem.orgs.map(o => <OrgBadge key={o} name={o} />) : <span className="text-xs" style={{ color: 'var(--text-muted)' }}>None assigned</span>}</div>
            </div>
            <div>
              <div className="text-xs font-semibold mb-2" style={{ color: 'var(--text-muted)' }}>Order History ({customerTx.length})</div>
              {customerTx.length === 0 ? (
                <p className="text-xs py-3" style={{ color: 'var(--text-muted)' }}>No recorded transactions for this customer yet.</p>
              ) : (
                <table className="table-soft">
                  <thead><tr><th>Invoice</th><th>Date</th><th>Organization</th><th>Amount</th></tr></thead>
                  <tbody>
                    {customerTx.map(tx => (
                      <tr key={tx.id}>
                        <td className="font-mono text-xs">{tx.id}</td>
                        <td className="text-xs">{formatDate(tx.date, settings)}</td>
                        <td><OrgBadge name={tx.org} /></td>
                        <td className="text-xs font-semibold">{peso(tx.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button className="btn-ghost" onClick={() => setViewItem(null)}>Close</button>
            </div>
          </div>
        </div>
      </Portal>}
    </div>
  )
}
