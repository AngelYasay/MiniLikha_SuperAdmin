import { useEffect, useRef, useState } from 'react'
import { NavIcon, resolveDisplayImage } from '../utils.jsx'
import { SIDEBAR_ITEMS } from '../constants.js'

function buildResults(q, data) {
  const t = q.trim().toLowerCase()
  if (t.length < 2) return []
  const has = (...vals) => vals.some(v => String(v ?? '').toLowerCase().includes(t))
  const { orgs = [], products = [], customers = [], transactions = [], inventory = [], materials = [], staff = [] } = data || {}
  return [
    { group: 'Pages', items: SIDEBAR_ITEMS.filter(s => has(s.label)).map(s => ({ id: s.key, title: s.label, sub: 'Go to page', page: s.key, icon: s.key })) },
    { group: 'Organizations', items: orgs.filter(o => has(o.name, o.code, o.desc, o.address)).map(o => ({ id: o.id, title: o.name, sub: `${o.code} · ${o.address}`, org: o.name, img: o.cover })) },
    { group: 'Products', items: products.filter(p => has(p.name, p.sku, p.category, p.org, p.desc)).map(p => ({ id: p.id, title: p.name, sub: `${p.sku} · ${p.org}`, page: 'products', focusType: 'products', focusId: p.id, img: p.image })) },
    { group: 'Inventory', items: inventory.filter(i => has(i.name, i.sku, i.category, i.org, i.status)).map(i => ({ id: i.id, title: i.name, sub: `${i.sku} · ${i.stock} left · ${i.status}`, page: 'inventory', focusType: 'inventory', focusId: i.id, tab: 'products', icon: 'inventory' })) },
    { group: 'Raw Materials', items: materials.filter(m => has(m.name, m.sku, m.category, m.org, m.supplier, m.status)).map(m => ({ id: m.id, title: m.name, sub: `${m.sku || 'MAT'} · ${m.stock} ${m.unit || 'units'} · ${m.status}`, page: 'inventory', focusType: 'inventory', focusId: m.id, tab: 'materials', icon: 'inventory' })) },
    { group: 'Customers', items: customers.filter(c => has(c.name, c.email, c.phone)).map(c => ({ id: c.id, title: c.name, sub: c.email || c.phone || 'Customer', page: 'customers', focusType: 'customers', focusId: c.id, initials: c.name })) },
    { group: 'Sales Management', items: transactions.filter(x => has(x.id, x.customer, x.product, x.org, x.status)).map(x => ({ id: x.id, title: `${x.id} — ${x.customer}`, sub: `${x.org} · ${x.status}`, page: 'transactions', focusType: 'transactions', focusId: x.id, icon: 'transactions' })) },
    { group: 'Staff', items: staff.filter(m => has(m.name, m.email, m.role, m.staffId)).map(m => ({ id: m.id, title: m.name, sub: m.role, page: 'staff', focusType: 'staff', focusId: m.id, initials: m.name })) },
  ].map(g => ({ ...g, items: g.items.slice(0, 4) })).filter(g => g.items.length)
}

function SearchResultThumb({ img, initials, icon, title }) {
  const safeSrc = resolveDisplayImage(img)
  const [broken, setBroken] = useState(false)
  useEffect(() => {
    setBroken(false)
  }, [safeSrc])
  if (safeSrc && !broken) {
    return <img src={safeSrc} alt="" onError={() => setBroken(true)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
  }
  const letters = String(initials || title || '').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase()
  if (initials || (!icon && letters)) return letters || '?'
  return <NavIcon name={icon} color="var(--primary)" />
}

export { buildResults }

export default function SearchBox({ search, setSearch, data, setPage, openOrg, onSelectResult }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [open, setOpen] = useState(false)
  const containerRef = useRef(null)

  useEffect(() => {
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false)
        setMobileOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [])

  const go = (r) => {
    if (onSelectResult) onSelectResult(r)
    else if (r.org) openOrg(r.org)
    else setPage(r.page)
    setSearch('')
    setOpen(false)
    setMobileOpen(false)
  }

  return (
    <div ref={containerRef} className="relative flex items-center">
    {/* Mobile: compact icon that opens a full-width search field */}
    <button type="button" className="topbar-icon-btn sm:hidden" aria-label="Search" aria-expanded={mobileOpen}
      onClick={() => { setMobileOpen(!mobileOpen); setOpen(true) }}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
    </button>
    <div className={`relative topbar-search ${mobileOpen ? 'open' : ''}`}>
      <div className="flex items-center gap-2 px-4 rounded-full text-sm"
        style={{ height: 30, background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
        </svg>
        <input
          value={search}
          onChange={e => { setSearch(e.target.value); setOpen(true) }}
          onFocus={() => setOpen(true)}
          autoFocus={mobileOpen}
          onKeyDown={e => {
            if (e.key === 'Escape') { setSearch(''); setOpen(false); setMobileOpen(false) }
            if (e.key === 'Enter') { const r = buildResults(search, data)[0]?.items[0]; if (r) go(r) }
          }}
          style={{ border: 'none', background: 'transparent', outline: 'none', flex: 1, fontSize: 13 }}
          placeholder="Search everything..." />
        {search && (
          <button onClick={() => { setSearch(''); setOpen(false) }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 14, lineHeight: 1 }}>✕</button>
        )}
      </div>

      {/* Search results dropdown */}
      {open && search.trim().length > 1 && (() => {
        const groups = buildResults(search, data)
        return (
          <div className="dropdown-anim topbar-dropdown" style={{ position: 'absolute', top: 36, right: 0, width: 400, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, boxShadow: 'var(--shadow)', zIndex: 200, maxHeight: 440, overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
            {groups.length === 0 && <div style={{ padding: 16, fontSize: 13, color: 'var(--text-muted)', textAlign: 'center' }}>No results for "{search}"</div>}
            {groups.map(g => (
              <div key={g.group} style={{ paddingBottom: 4 }}>
                <div style={{ padding: '10px 14px 4px', fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{g.group}</div>
                {g.items.map(r => (
                  <button key={g.group + r.id} onClick={() => go(r)}
                    className="flex items-center gap-3 w-full text-left"
                    style={{ padding: '7px 14px', fontSize: 13, background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text)' }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'none'}>
                    <span className="flex items-center justify-center flex-shrink-0" style={{ width: 30, height: 30, borderRadius: 8, background: 'var(--primary-light)', overflow: 'hidden', fontSize: 11, fontWeight: 700, color: 'var(--primary)' }}>
                      <SearchResultThumb img={r.img} initials={r.initials} icon={r.icon} title={r.title} />
                    </span>
                    <span style={{ minWidth: 0 }}>
                      <span className="block truncate font-medium">{r.title}</span>
                      <span className="block truncate" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{r.sub}</span>
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )
      })()}
    </div>
    </div>
  )
}
