import { useEffect, useState } from 'react'
import { OrgBadge, StatusBadge, Portal, ConfirmModal, Pagination, ProductThumb, productImage, useFocusFlash } from '../utils.jsx'
import { uploadsApi } from '../api/resources.js'
import { formatDateTime, useAppSettings } from '../settings.js'
import beadsImg from '../assets/materials/beads.jpg'
import cordsImg from '../assets/materials/cords.jpg'
import findingsImg from '../assets/materials/findings.jpg'
import yarnImg from '../assets/materials/yarn.jpg'
import stuffingImg from '../assets/materials/stuffing.jpg'
import notionsImg from '../assets/materials/notions.jpg'
import clayImg from '../assets/materials/clay.jpg'
import paintsImg from '../assets/materials/paints.jpg'

const MATERIAL_IMG = { Beads: beadsImg, 'Cords & Wires': cordsImg, Findings: findingsImg, Yarn: yarnImg, Stuffing: stuffingImg, Notions: notionsImg, Clay: clayImg, 'Paints & Finishes': paintsImg }
// Fallback for stock items that aren't in the catalog: match by what the name describes
const KEYWORD_IMG = [[/cord|wire|thread/i, cordsImg], [/yarn|macrame|crochet/i, yarnImg], [/clay|terracotta|figurine/i, clayImg], [/resin|pendant|clasp/i, findingsImg], [/bead|pearl/i, beadsImg]]
import { Segmented, PageHeader, KpiCard, Icon } from '../ui.jsx'

// Stock level meter: how full the shelf is, relative to 4× the minimum stock
function StockLevel({ stock, min }) {
  const pct = Math.min(100, Math.round((stock / Math.max(1, min * 4)) * 100))
  const tone = stock <= 0 ? '#dc2626' : stock <= min ? '#f59e0b' : stock <= min * 1.5 ? '#facc15' : '#22c55e'
  const label = stock <= 0 ? 'Empty' : stock <= min ? 'Low' : stock <= min * 1.5 ? 'Medium' : 'High'
  return (
    <div style={{ minWidth: 96 }} title={`${pct}% of target`}>
      <div style={{ height: 6, borderRadius: 99, background: 'var(--track)', overflow: 'hidden' }}>
        <div className="bar-fill" style={{ width: `${pct}%`, height: '100%', borderRadius: 99, background: tone }} />
      </div>
      <div className="text-xs mt-1" style={{ color: tone, fontWeight: 600 }}>{label} · {pct}%</div>
    </div>
  )
}

export default function Inventory({ inventory: products_, setInventory: setProducts_, materials = [], setMaterials, suppliers = [], onSaveInventory, onRestockInventory, onDeleteInventory, orgs, toast, products = [], focus, clearFocus }) {
  const settings = useAppSettings()
  const [tab, setTab] = useState('products')
  const isRaw = tab === 'materials'
  const isSupplier = tab === 'suppliers'
  const imageFor = (item) => item.image || (isRaw ? MATERIAL_IMG[item.category] : productImage(products, item.name, item.org) || KEYWORD_IMG.find(([re]) => re.test(item.name))?.[1]) || ''
  // Both tabs share the same table + edit modal; only the list differs
  const inventory = isRaw ? materials : products_
  const setInventory = isRaw ? setMaterials : setProducts_
  const [filterOrg, setFilterOrg] = useState('All')
  const [filterStatus, setFilterStatus] = useState('All')
  const [search, setSearch] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [editItem, setEditItem] = useState(null)
  const [restockItem, setRestockItem] = useState(null)
  const [restockQty, setRestockQty] = useState('10')
  const [confirm, setConfirm] = useState(null)
  const [viewSupplier, setViewSupplier] = useState(null)
  const [page, setPage] = useState(1)
  const PER_PAGE = 30

  const thresholdFor = (orgName) => {
    const val = parseInt(orgs.find(o => o.name === orgName)?.threshold, 10)
    return isNaN(val) ? 10 : val
  }

  const defaultOrg = orgs[0]?.name || ''
  const emptyForm = { name: '', org: defaultOrg, category: '', stock: '', reorder: String(thresholdFor(defaultOrg)), unit: '', supplier: '', image: '' }
  const [form, setForm] = useState(emptyForm)

  const getStatus = (stock, reorder) => {
    if (stock <= 0) return 'Out of Stock'
    if (stock <= reorder * 0.3) return 'Critical Low'
    if (stock <= reorder) return 'Low Stock'
    if (stock <= reorder * 1.5) return 'Reorder Soon'
    return 'Sufficient'
  }

  useEffect(() => {
    if (focus?.type !== 'inventory' || !focus.id) return
    const nextTab = focus.tab === 'suppliers'
      ? 'suppliers'
      : focus.tab === 'materials' || (!focus.tab && materials.some(m => String(m.id) === String(focus.id)))
        ? 'materials'
        : 'products'
    setTab(nextTab)
    setFilterOrg('All')
    setFilterStatus('All')
    setSearch('')
    setPage(1)
  }, [focus, materials])

  const matchedInv = focus?.type === 'inventory' && focus.id
    ? inventory.find(item => String(item.id) === String(focus.id) || String(item.id) === `prod-${focus.id}`)
    : null
  const resolvedFocus = matchedInv ? { ...focus, id: String(matchedInv.id) } : focus
  useFocusFlash(resolvedFocus, 'inventory', clearFocus)

  const filtered = inventory.filter(i =>
    (filterOrg === 'All' || i.org === filterOrg) &&
    (filterStatus === 'All' || i.status === filterStatus) &&
    [i.name, i.sku, i.category, i.supplier].join(' ').toLowerCase().includes(search.toLowerCase())
  )
  const supplierFiltered = suppliers.filter(s =>
    (filterOrg === 'All' || s.orgId === orgs.find(o => o.name === filterOrg)?.id) &&
    [
      s.name,
      s.contactPerson,
      s.email,
      s.phone,
      s.address,
      s.sourceId,
      s.externalSource,
      s.platformOrLink,
      s.materialFocus,
      s.paymentTerms,
    ].join(' ').toLowerCase().includes(search.toLowerCase())
  )
  const visibleRows = isSupplier ? supplierFiltered : filtered
  const pageCount = Math.max(1, Math.ceil(visibleRows.length / PER_PAGE))
  const curPage = Math.min(page, pageCount)
  const paged = visibleRows.slice((curPage - 1) * PER_PAGE, curPage * PER_PAGE)

  const nextSku = () => {
    const prefix = isRaw ? 'MAT' : 'INV'
    const maxNum = inventory.reduce((m, i) => {
      const n = parseInt((i.sku || '').split('-').pop(), 10)
      return isNaN(n) ? m : Math.max(m, n)
    }, 0)
    return `${prefix}-${String(maxNum + 1).padStart(3, '0')}`
  }

  const openAdd = () => {
    const orgName = filterOrg !== 'All' ? filterOrg : (orgs[0]?.name || '')
    setForm({ name: '', org: orgName, category: isRaw ? 'Beads' : '', stock: '0', reorder: String(thresholdFor(orgName)), unit: isRaw ? 'packs' : 'units', supplier: '', image: '' })
    setEditItem(null)
    setShowModal(true)
  }

  const openEdit = (i) => {
    setForm({ name: i.name, org: i.org, category: i.category, stock: i.stock, reorder: i.reorder ?? thresholdFor(i.org), unit: i.unit || '', supplier: i.supplier || '', image: i.image || '' })
    setEditItem(i)
    setShowModal(true)
  }

  const handleImage = async (file) => {
    if (!file) return
    if (!file.type.startsWith('image/')) { toast({ msg: 'Please choose an image file.', type: 'error' }); return }
    if (file.size > 5 * 1024 * 1024) { toast({ msg: 'Image must be 5 MB or smaller.', type: 'error' }); return }
    try {
      const { url } = await uploadsApi.uploadImage(file, isRaw ? 'materials' : 'inventory_items')
      setForm(f => ({ ...f, image: url }))
      toast({ msg: 'Image uploaded.', type: 'success' })
    } catch (err) {
      toast({ msg: err.message || 'Image upload failed.', type: 'error' })
    }
  }

  const openRestock = (i) => {
    setRestockItem(i)
    setRestockQty('10')
  }

  const handleRestock = async () => {
    if (!restockItem) return
    const add = parseInt(restockQty, 10)
    if (isNaN(add) || add <= 0) { toast({ msg: 'Enter a valid restock quantity.', type: 'error' }); return }
    if (onRestockInventory) {
      const ok = await onRestockInventory(restockItem.id, add, isRaw)
      if (ok) setRestockItem(null)
      return
    }
    const newStock = Number(restockItem.stock) + add
    const reorder = Number(restockItem.reorder ?? thresholdFor(restockItem.org))
    const status = getStatus(newStock, reorder)
    const audited = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    setInventory(inventory.map(i => i.id === restockItem.id ? { ...i, stock: newStock, status, audited } : i))
    toast({ msg: `Restocked ${restockItem.name} (+${add}).`, type: 'success' })
    setRestockItem(null)
  }

  const handleSave = async () => {
    if (!form.name.trim()) { toast({ msg: 'Item name is required.', type: 'error' }); return }
    const stock = +form.stock || 0
    const reorder = form.reorder === '' ? thresholdFor(form.org) : +form.reorder
    const status = getStatus(stock, reorder)
    const audited = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    if (onSaveInventory) {
      const payload = {
        name: form.name.trim(),
        org: form.org,
        category: form.category.trim() || (isRaw ? 'Beads' : 'General'),
        unit: form.unit.trim() || (isRaw ? 'packs' : 'units'),
        supplier: form.supplier.trim(),
        stock,
        reorder,
        image: form.image || '',
      }
      const ok = await onSaveInventory(payload, editItem, isRaw)
      if (ok) setShowModal(false)
      return
    }
    if (editItem) {
      setInventory(inventory.map(i => i.id === editItem.id ? { ...i, ...(isRaw ? form : { name: form.name.trim(), org: form.org, category: form.category.trim(), unit: form.unit }), stock, reorder, status, audited } : i))
      toast({ msg: isRaw ? 'Raw material updated.' : 'Inventory item updated.', type: 'success' })
    } else {
      const newItem = {
        id: Date.now(),
        sku: nextSku(),
        name: form.name.trim(),
        org: form.org,
        category: form.category.trim() || (isRaw ? 'Beads' : 'General'),
        unit: form.unit.trim() || (isRaw ? 'packs' : 'units'),
        supplier: form.supplier.trim(),
        stock,
        reorder,
        status,
        audited,
      }
      setInventory([...inventory, newItem])
      toast({ msg: isRaw ? 'Raw material added.' : 'Inventory item added.', type: 'success' })
    }
    setShowModal(false)
  }

  const handleDelete = async (id) => {
    if (onDeleteInventory) {
      await onDeleteInventory(id, isRaw)
      setConfirm(null)
      return
    }
    setInventory(inventory.filter(i => i.id !== id)); setConfirm(null); toast({ msg: isRaw ? 'Raw material removed.' : 'Item removed from inventory.', type: 'success' })
  }

  const criticalCount = inventory.filter(i => i.status === 'Critical Low' || i.status === 'Out of Stock').length

  const units = inventory.reduce((n, i) => n + i.stock, 0)
  const needReorder = inventory.filter(i => i.status !== 'Sufficient').length
  const outCount = inventory.filter(i => i.status === 'Out of Stock').length
  const noun = isRaw ? 'materials' : 'items'
  const activeSupplierCount = suppliers.filter(s => s.isActive).length
  const supplierOrgCount = new Set(suppliers.map(s => s.orgId).filter(Boolean)).size
  const supplierOrgName = viewSupplier
    ? orgs.find(o => o.id === viewSupplier.orgId)?.name || viewSupplier.externalSource || 'Unknown organization'
    : ''

  return (
    <div>
      <PageHeader title="Inventory Management" sub="Monitor stock levels for finished products and the raw materials used to make them.">
        {criticalCount > 0 && <span className="badge-critical flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold"><Icon name="alert" size={13} /> {criticalCount} critical alert{criticalCount > 1 ? 's' : ''}</span>}
      </PageHeader>

      {isSupplier ? (
        <div className="grid grid-cols-4 gap-4 mb-5 stagger">
          <KpiCard icon="box" label="Suppliers" value={suppliers.length} />
          <KpiCard icon="orders" label="Active Suppliers" value={activeSupplierCount} />
          <KpiCard icon="users" label="Organizations" value={supplierOrgCount} />
          <KpiCard icon="alert" label="Inactive Suppliers" value={suppliers.length - activeSupplierCount} />
        </div>
      ) : (
        <div className="grid grid-cols-4 gap-4 mb-5 stagger">
          <KpiCard icon="box" label={isRaw ? 'Materials Tracked' : 'Items Tracked'} value={inventory.length} />
          <KpiCard icon="orders" label="Units on Hand" value={units.toLocaleString()} />
          <KpiCard icon="refresh" label="Need Reorder" value={needReorder} />
          <KpiCard icon="alert" label="Out of Stock" value={outCount} />
        </div>
      )}

      <div className="flex items-center gap-3 mb-4 flex-wrap">
        <Segmented solid value={tab} onChange={(t) => { setTab(t); setFilterStatus('All'); setSearch(''); setPage(1) }}
          options={[['products', `Products (${products_.length})`], ['materials', `Raw Materials (${materials.length})`], ['suppliers', `Suppliers (${suppliers.length})`]]} />
        <div className="flex-1" />
        <select className="pill-select" style={{ padding: '8px 12px' }} value={filterOrg} onChange={e => { setFilterOrg(e.target.value); setPage(1) }} aria-label="Organization">
          <option value="All">All organizations</option>
          {orgs.map(o => <option key={o.id}>{o.name}</option>)}
        </select>
        {!isSupplier && (
          <select className="pill-select" style={{ padding: '8px 12px' }} value={filterStatus} onChange={e => { setFilterStatus(e.target.value); setPage(1) }} aria-label="Status">
            <option value="All">All statuses</option>
            {['Sufficient', 'Reorder Soon', 'Low Stock', 'Critical Low', 'Out of Stock'].map(s => <option key={s}>{s}</option>)}
          </select>
        )}
        <div className="relative inv-search" style={{ width: 'min(240px, 100%)' }}>
          <span className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }}><Icon name="search" size={15} /></span>
          <input style={{ paddingLeft: 34, borderRadius: 10 }} placeholder={isSupplier ? 'Search supplier, contact, email or source' : isRaw ? 'Search material, ID or supplier' : 'Search name or product ID'} value={search} onChange={e => { setSearch(e.target.value); setPage(1) }} aria-label="Search inventory" />
        </div>
      </div>

      <div className="card overflow-x-auto" style={{ padding: 8 }}>
        <table className="table-soft" style={{ minWidth: 900 }}>
          <thead>
            {isSupplier ? (
              <tr><th>SUPPLIER ID</th><th>SUPPLIER NAME</th><th>ORGANIZATION</th><th>CONTACT PERSON</th><th>EMAIL</th><th>PHONE</th><th>STATUS</th></tr>
            ) : (
              <tr>
                <th>{isRaw ? 'Material ID' : 'Product ID'}</th><th>{isRaw ? 'Material Name' : 'Product Name'}</th><th>Division</th><th>{isRaw ? 'Type / Supplier' : 'Category'}</th>
                <th style={{ width: 190 }}>Stock / Minimum</th><th>Status</th><th>Last Restocked</th>
              </tr>
            )}
          </thead>
          <tbody>
            {isSupplier ? paged.map(supplier => {
              const orgName = orgs.find(o => o.id === supplier.orgId)?.name || supplier.externalSource || 'Unknown organization'
              return (
                <tr key={supplier.id} onClick={() => setViewSupplier(supplier)} style={{ cursor: 'pointer' }} title="Click to view supplier details">
                  <td className="font-mono text-xs whitespace-nowrap" style={{ color: 'var(--primary)', fontWeight: 600 }}>{supplier.sourceId || supplier.id}</td>
                  <td className="font-medium text-sm">{supplier.name}</td>
                  <td><OrgBadge name={orgName} /></td>
                  <td className="text-sm">{supplier.contactPerson || '—'}</td>
                  <td className="text-xs">{supplier.email || '—'}</td>
                  <td className="text-xs">{supplier.phone || '—'}</td>
                  <td><StatusBadge s={supplier.isActive ? 'Active' : 'Inactive'} /></td>
                </tr>
              )
            }) : paged.map(item => (
              <tr key={item.id} data-focus-id={`inventory:${item.id}`}>
                <td className="font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text)' }}>{item.sku || '—'}</td>
                <td>
                  <div className="flex items-center gap-3">
                    <ProductThumb src={imageFor(item)} name={item.name} />
                    <span className="font-medium text-sm">{item.name}</span>
                  </div>
                </td>
                <td className="whitespace-nowrap"><OrgBadge name={item.org} /></td>
                <td>
                  <div className="text-sm">{item.category}</div>
                  {isRaw && <div className="text-xs" style={{ color: 'var(--text-muted)' }}>{item.supplier}</div>}
                </td>
                <td>
                  <div className="text-sm whitespace-nowrap mb-1"><span className="font-semibold">{item.stock}</span><span style={{ color: 'var(--text-muted)' }}> / {item.reorder}{item.unit ? ` ${item.unit}` : ''}</span></div>
                  <StockLevel stock={item.stock} min={item.reorder} />
                </td>
                <td className="whitespace-nowrap"><StatusBadge s={item.status} /></td>
                <td className="text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{formatDateTime(item.updatedAt || item.audited, settings)}</td>
              </tr>
            ))}
            {visibleRows.length === 0 && <tr><td colSpan={isSupplier ? 7 : 7} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>No {isSupplier ? 'suppliers' : noun} match your filters.</td></tr>}
          </tbody>
        </table>
        <Pagination page={curPage} total={visibleRows.length} perPage={PER_PAGE} onChange={setPage} />
      </div>
      <div className="text-xs mt-2 px-1" style={{ color: 'var(--text-muted)' }}>
        Showing {visibleRows.length} of {isSupplier ? suppliers.length : inventory.length} {isSupplier ? 'suppliers' : noun}
      </div>

      {viewSupplier && <Portal>
        <div className="modal-overlay" onClick={() => setViewSupplier(null)}>
          <div className="card" style={{ width: 'min(620px, 94vw)', maxHeight: '90vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-start gap-3 mb-4">
              <div>
                <h2 className="font-bold text-lg">{viewSupplier.name}</h2>
                <div className="font-mono text-xs mt-1" style={{ color: 'var(--primary)', fontWeight: 600 }}>{viewSupplier.sourceId || viewSupplier.id}</div>
              </div>
              <button onClick={() => setViewSupplier(null)} style={{ fontSize: 20, color: 'var(--text-muted)', background: 'none', border: 'none', cursor: 'pointer' }}>✕</button>
            </div>

            <div className="flex flex-wrap gap-2 mb-4">
              <OrgBadge name={supplierOrgName} />
              <StatusBadge s={viewSupplier.isActive ? 'Active' : 'Inactive'} />
            </div>

            <div className="grid grid-cols-2 gap-3 mb-4">
              {[
                ['Contact Person', viewSupplier.contactPerson],
                ['Email', viewSupplier.email],
                ['Phone', viewSupplier.phone],
                ['Address', viewSupplier.address],
                ['Platform / Link', viewSupplier.platformOrLink],
                ['Material Focus', viewSupplier.materialFocus],
                ['Payment Terms', viewSupplier.paymentTerms],
                ['Lead Time (days)', viewSupplier.leadTimeDays || 0],
                ['External Source', viewSupplier.externalSource],
                ['External ID', viewSupplier.externalId],
                ['Last Synced', viewSupplier.syncedAt ? formatDateTime(viewSupplier.syncedAt, settings) : '—'],
                ['Created', viewSupplier.createdAt ? formatDateTime(viewSupplier.createdAt, settings) : '—'],
              ].map(([label, value]) => (
                <div key={label} className="p-3 rounded-lg" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
                  <div className="text-xs mb-1" style={{ color: 'var(--text-muted)' }}>{label}</div>
                  {label === 'Platform / Link' && value && /^https?:\/\//i.test(value)
                    ? <a className="text-sm font-medium" href={value} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', overflowWrap: 'anywhere' }}>{value}</a>
                    : <div className="text-sm font-medium" style={{ overflowWrap: 'anywhere' }}>{value || '—'}</div>}
                </div>
              ))}
            </div>

            <div className="p-3 rounded-lg" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
              <div className="text-xs mb-1" style={{ color: 'var(--text-muted)' }}>Notes</div>
              <div className="text-sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{viewSupplier.notes || '—'}</div>
            </div>

            <div className="flex justify-end mt-5">
              <button className="btn-ghost" onClick={() => setViewSupplier(null)}>Close</button>
            </div>
          </div>
        </div>
      </Portal>}

      {confirm && <ConfirmModal msg={`Remove "${confirm.name}" from inventory?`} onConfirm={() => handleDelete(confirm.id)} onCancel={() => setConfirm(null)} />}

      {restockItem && <Portal>
        <div className="modal-overlay" onClick={() => setRestockItem(null)}>
          <div className="card" style={{ width: 'min(380px, 94vw)' }} onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-4">
              <div>
                <h2 className="font-bold text-lg">Restock {isRaw ? 'Material' : 'Item'}</h2>
                <div className="text-xs" style={{ color: 'var(--text-muted)' }}>{restockItem.name} · Current: {restockItem.stock} {restockItem.unit || 'units'}</div>
              </div>
              <button onClick={() => setRestockItem(null)} style={{ fontSize: 20, color: 'var(--text-muted)', background: 'none', border: 'none', cursor: 'pointer' }}>✕</button>
            </div>
            <div className="mb-3">
              <label className="block text-xs mb-1 font-medium">Quantity to Add</label>
              <input type="number" min="1" value={restockQty} onChange={e => setRestockQty(e.target.value)} autoFocus />
            </div>
            {parseInt(restockQty, 10) > 0 && (
              <div className="mb-4 text-xs p-2.5 rounded-lg" style={{ background: 'var(--tint)' }}>
                New stock: <strong>{Number(restockItem.stock) + parseInt(restockQty, 10)}</strong> · Status: <StatusBadge s={getStatus(Number(restockItem.stock) + parseInt(restockQty, 10), Number(restockItem.reorder ?? 10))} />
              </div>
            )}
            <div className="flex justify-end gap-3">
              <button className="btn-ghost" onClick={() => setRestockItem(null)}>Cancel</button>
              <button className="btn-primary" onClick={handleRestock}>Confirm Restock</button>
            </div>
          </div>
        </div>
      </Portal>}

      {showModal && <Portal>
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="card" style={{ width: 'min(420px, 94vw)' }} onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-4">
              <div>
                <h2 className="font-bold text-lg">{editItem ? (isRaw ? 'Edit Raw Material' : 'Edit Inventory Item') : (isRaw ? 'Add Raw Material' : 'Add Inventory Item')}</h2>
                <div className="font-mono text-xs" style={{ color: 'var(--primary)' }}>ID: {editItem ? editItem.sku : nextSku()}</div>
              </div>
              <button onClick={() => setShowModal(false)} style={{ fontSize: 20, color: 'var(--text-muted)', background: 'none', border: 'none', cursor: 'pointer' }}>✕</button>
            </div>
            <div className="mb-3">
              <label className="block text-xs mb-1 font-medium">Item Image</label>
              <div className="flex gap-3 items-stretch">
                <label className="dropzone" onDragOver={e => e.preventDefault()}
                  onDrop={e => { e.preventDefault(); handleImage(e.dataTransfer.files[0]) }}>
                  {form.image
                    ? <img src={form.image} alt="Item preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    : <span style={{ fontSize: 11, color: 'var(--text-muted)', textAlign: 'center', lineHeight: 1.4 }}>Upload</span>}
                  <input type="file" accept="image/*" style={{ display: 'none' }} onChange={e => handleImage(e.target.files[0])} />
                </label>
                <div className="flex-1 flex flex-col gap-2 justify-center">
                  <input value={form.image || ''} onChange={e => setForm({ ...form, image: e.target.value })} placeholder="Or paste an image URL" />
                  {form.image && <button type="button" className="btn-ghost" style={{ padding: '4px 10px', fontSize: 12, alignSelf: 'flex-start' }} onClick={() => setForm({ ...form, image: '' })}>Remove image</button>}
                </div>
              </div>
            </div>
            <div className="mb-3">
              <label className="block text-xs mb-1 font-medium">Item Name *</label>
              <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Product or material name" />
            </div>
            <div className="grid grid-cols-2 gap-3 mb-3">
              <div>
                <label className="block text-xs mb-1 font-medium">Organization</label>
                <select value={form.org} onChange={e => setForm({ ...form, org: e.target.value, reorder: editItem ? form.reorder : String(thresholdFor(e.target.value)) })}>
                  {orgs.map(o => <option key={o.id}>{o.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs mb-1 font-medium">{isRaw ? 'Material Type' : 'Category'}</label>
                <input value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} placeholder={isRaw ? 'e.g. Yarn' : 'e.g. Crafting Kits'} />
              </div>
            </div>
            {isRaw && (
              <div className="grid grid-cols-2 gap-3 mb-3">
                <div>
                  <label className="block text-xs mb-1 font-medium">Unit</label>
                  <input value={form.unit} onChange={e => setForm({ ...form, unit: e.target.value })} placeholder="e.g. skeins" />
                </div>
                <div>
                  <label className="block text-xs mb-1 font-medium">Supplier</label>
                  <input value={form.supplier} onChange={e => setForm({ ...form, supplier: e.target.value })} placeholder="Supplier name" />
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3 mb-4">
              <div>
                <label className="block text-xs mb-1 font-medium">Current Stock</label>
                <input value={form.stock} onChange={e => setForm({ ...form, stock: e.target.value })} placeholder="0" type="number" />
              </div>
              <div>
                <label className="block text-xs mb-1 font-medium">Minimum Stock</label>
                <input value={form.reorder} onChange={e => setForm({ ...form, reorder: e.target.value })} placeholder="10" type="number" />
              </div>
            </div>
            {form.stock !== '' && form.reorder !== '' && (
              <div className="mb-3 text-xs p-2 rounded" style={{ background: 'var(--tint)' }}>
                Status will be: <strong><StatusBadge s={getStatus(+form.stock, +form.reorder)} /></strong>
              </div>
            )}
            <div className="flex justify-end gap-3">
              <button className="btn-ghost" onClick={() => setShowModal(false)}>Cancel</button>
              <button className="btn-primary" onClick={handleSave}>{editItem ? 'Save Changes' : (isRaw ? 'Add Material' : 'Add Item')}</button>
            </div>
          </div>
        </div>
      </Portal>}
    </div>
  )
}
