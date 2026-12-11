import { useState } from 'react'
import { Pagination, useSwipeToDelete } from '../utils.jsx'
import { formatDateTime, useAppSettings } from '../settings.js'

function NotificationRow({ n, isLast, typeColor, typeBg, typeLabel, settings, onOpen, onRemove }) {
  const { offsetX, swiping, handlers, consumeSwipeClick } = useSwipeToDelete(() => onRemove(null, n.id))
  const [hovered, setHovered] = useState(false)
  const baseBg = n.unread ? '#fdf5f8' : 'var(--surface)'
  const hoverBg = n.unread ? '#faedf3' : 'var(--bg)'

  return (
    <div style={{ position: 'relative', overflow: 'hidden', borderBottom: !isLast ? '1px solid var(--border)' : 'none' }}>
      {offsetX < 0 && (
        <div aria-hidden="true" style={{ position: 'absolute', inset: 0, background: '#dc2626', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', paddingRight: 20, fontSize: 12, fontWeight: 600 }}>
          Delete
        </div>
      )}
      <div
        {...handlers}
        onClick={() => { if (consumeSwipeClick()) return; onOpen(n) }}
        style={{
          position: 'relative',
          padding: '14px 20px',
          background: hovered ? hoverBg : baseBg,
          cursor: 'pointer',
          display: 'flex',
          gap: 14,
          alignItems: 'flex-start',
          transform: offsetX ? `translateX(${offsetX}px)` : undefined,
          transition: swiping ? 'none' : 'transform 0.2s ease, background 0.15s ease',
          touchAction: 'pan-y',
          userSelect: swiping ? 'none' : undefined,
        }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}>
        <div style={{ width: 36, height: 36, borderRadius: '50%', background: typeBg(n.type), display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          {n.type === 'warning' && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={typeColor(n.type)} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>}
          {n.type === 'success' && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={typeColor(n.type)} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>}
          {n.type === 'info' && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={typeColor(n.type)} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>}
        </div>
        <div style={{ flex: 1 }}>
          <div className="flex items-start justify-between gap-4">
            <div style={{ fontSize: 13.5, lineHeight: 1.45, color: 'var(--text)', fontWeight: n.unread ? 600 : 400 }}>{n.text}</div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <span style={{ background: typeBg(n.type), color: typeColor(n.type), fontSize: 10, fontWeight: 600, padding: '2px 8px', borderRadius: 10 }}>{typeLabel(n.type)}</span>
              <button type="button" title="Delete notification" aria-label="Delete notification" onClick={(e) => onRemove(e, n.id)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 14, lineHeight: 1, padding: '2px 4px' }}>✕</button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{formatDateTime(n.createdAt || n.time, settings)}</span>
            {n.unread && <span className="whitespace-nowrap" style={{ fontSize: 11, color: 'var(--primary)', fontWeight: 500 }}>• Unread</span>}
            <span className="whitespace-nowrap" style={{ fontSize: 11, color: 'var(--primary)', fontWeight: 500, marginLeft: 'auto' }}>Go to {n.nav} →</span>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function NotificationsPage({ notifications, setNotifications, setPage, onMarkNotificationRead, onMarkAllRead, onDeleteNotification, onDeleteAllNotifications, openNotification }) {
  const settings = useAppSettings()
  const [page, setCurrentPage] = useState(1)
  const PER_PAGE = 30
  const typeColor = (t) => t === 'warning' ? '#d97706' : t === 'success' ? '#16a34a' : 'var(--primary)'
  const typeBg = (t) => t === 'warning' ? '#fef9c3' : t === 'success' ? '#dcfce7' : 'var(--primary-light)'
  const typeLabel = (t) => t === 'warning' ? 'Alert' : t === 'success' ? 'Success' : 'Info'
  const unread = notifications.filter(n => n.unread).length
  const pageCount = Math.max(1, Math.ceil(notifications.length / PER_PAGE))
  const curPage = Math.min(page, pageCount)
  const paged = notifications.slice((curPage - 1) * PER_PAGE, curPage * PER_PAGE)

  const removeOne = (e, id) => {
    e?.stopPropagation?.()
    if (onDeleteNotification) onDeleteNotification(id)
    else setNotifications(notifications.filter(x => x.id !== id))
  }

  const openOne = (n) => {
    if (openNotification) openNotification(n)
    else {
      if (onMarkNotificationRead) onMarkNotificationRead(n.id)
      else setNotifications(notifications.map(x => x.id === n.id ? { ...x, unread: false } : x))
      setPage(n.nav)
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <h1 className="page-title">Notifications</h1>
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{unread > 0 ? `${unread} unread notification${unread > 1 ? 's' : ''}` : 'All caught up!'}</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {unread > 0 && (
            <button className="btn-ghost text-sm" onClick={() => onMarkAllRead ? onMarkAllRead() : setNotifications(notifications.map(n => ({ ...n, unread: false })))}>
              Mark all as read
            </button>
          )}
          {notifications.length > 0 && (
            <button className="btn-ghost text-sm" style={{ color: '#dc2626' }} onClick={() => onDeleteAllNotifications ? onDeleteAllNotifications() : setNotifications([])}>
              Delete all
            </button>
          )}
        </div>
      </div>

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        {notifications.length === 0 && (
          <div style={{ padding: '40px 20px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13.5 }}>
            No notifications yet. Events like new sales, low stock alerts, and staff updates will appear here.
          </div>
        )}
        {paged.map((n, i) => (
          <NotificationRow
            key={n.id}
            n={n}
            isLast={i === paged.length - 1}
            typeColor={typeColor}
            typeBg={typeBg}
            typeLabel={typeLabel}
            settings={settings}
            onOpen={openOne}
            onRemove={removeOne}
          />
        ))}
      </div>
      <Pagination page={curPage} total={notifications.length} perPage={PER_PAGE} onChange={setCurrentPage} />
    </div>
  )
}
