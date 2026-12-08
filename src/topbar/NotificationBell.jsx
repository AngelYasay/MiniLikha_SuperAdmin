import { useState } from 'react'
import { useSwipeToDelete } from '../utils.jsx'
import { formatDateTime, useAppSettings } from '../settings.js'

function BellNotificationRow({ n, typeColor, settings, onOpen, onRemove }) {
  const { offsetX, swiping, handlers, consumeSwipeClick } = useSwipeToDelete(() => onRemove(n.id))
  const [hovered, setHovered] = useState(false)
  const baseBg = n.unread ? '#fdf5f8' : 'var(--surface)'
  const hoverBg = n.unread ? '#faedf3' : 'var(--bg)'

  return (
    <div style={{ position: 'relative', overflow: 'hidden', borderBottom: '1px solid var(--border)' }}>
      {offsetX < 0 && (
        <div aria-hidden="true" style={{ position: 'absolute', inset: 0, background: '#dc2626', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', paddingRight: 16, fontSize: 11.5, fontWeight: 600 }}>
          Delete
        </div>
      )}
      <div
        {...handlers}
        onClick={() => { if (consumeSwipeClick()) return; onOpen(n) }}
        style={{
          position: 'relative',
          padding: '10px 14px',
          background: hovered ? hoverBg : baseBg,
          cursor: 'pointer',
          display: 'flex',
          gap: 10,
          alignItems: 'flex-start',
          transform: offsetX ? `translateX(${offsetX}px)` : undefined,
          transition: swiping ? 'none' : 'transform 0.2s ease, background 0.15s ease',
          touchAction: 'pan-y',
          userSelect: swiping ? 'none' : undefined,
        }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}>
        <span style={{ width: 8, height: 8, borderRadius: '50%', background: n.unread ? typeColor : 'transparent', border: n.unread ? 'none' : '1.5px solid #e0d0d4', flexShrink: 0, marginTop: 4 }} />
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 12.5, lineHeight: 1.4, color: 'var(--text)', fontWeight: n.unread ? 500 : 400 }}>{n.text}</div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>{formatDateTime(n.createdAt || n.time, settings)}</div>
        </div>
      </div>
    </div>
  )
}

export default function NotificationBell({ showBell, setShowBell, setShowUser, notifications, setNotifications, onMarkNotificationRead, onDeleteNotification, openNotification, unreadCount, clearAll, setPage }) {
  const settings = useAppSettings()
  return (
    <div className="relative" style={{ marginLeft: 8 }}>
      <button className="flex items-center justify-center rounded-full" 
        style={{ width: 30, height: 30, background: showBell ? 'var(--primary-light)' : 'transparent', border: '1px solid var(--border)' }}
        onClick={e => { e.stopPropagation(); setShowBell(!showBell); setShowUser(false) }}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={showBell ? 'var(--primary)' : 'var(--text-muted)'} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
          <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
        </svg>
      </button>
      {unreadCount > 0 && <span style={{ position: 'absolute', top: -2, right: -2, background: 'var(--primary)', color: '#fff', fontSize: 9, borderRadius: '50%', width: 14, height: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, pointerEvents: 'none' }}>{unreadCount}</span>}

      {showBell && (
        <div className="dropdown-anim topbar-dropdown" style={{ position: 'absolute', top: 40, right: 0, width: 340, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, boxShadow: 'var(--shadow)', zIndex: 100, maxHeight: 'min(420px, calc(100vh - 140px))', display: 'flex', flexDirection: 'column' }} onClick={e => e.stopPropagation()}>
          <div className="flex justify-between items-center flex-shrink-0" style={{ padding: '12px 14px 8px', borderBottom: '1px solid var(--border)' }}>
            <span className="font-semibold text-sm">Notifications {unreadCount > 0 && <span style={{ background: 'var(--primary)', color: '#fff', fontSize: 10, borderRadius: 10, padding: '1px 6px', marginLeft: 4 }}>{unreadCount}</span>}</span>
            {unreadCount > 0 && <button onClick={clearAll} style={{ fontSize: 12, color: 'var(--primary)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 500 }}>Mark all read</button>}
          </div>
          <div style={{ overflowY: 'auto', flex: 1 }}>
            {notifications.length === 0 && (
              <div style={{ padding: '24px 14px', textAlign: 'center', fontSize: 12.5, color: 'var(--text-muted)' }}>No notifications yet.</div>
            )}
            {notifications.slice(0, 5).map(n => {
              const typeColor = n.type === 'warning' ? '#d97706' : n.type === 'success' ? '#16a34a' : 'var(--primary)'
              return (
                <BellNotificationRow
                  key={n.id}
                  n={n}
                  typeColor={typeColor}
                  settings={settings}
                  onOpen={(item) => {
                    if (openNotification) openNotification(item)
                    else {
                      if (onMarkNotificationRead) onMarkNotificationRead(item.id)
                      else setNotifications(notifications.map(x => x.id === item.id ? { ...x, unread: false } : x))
                      setPage(item.nav)
                    }
                    setShowBell(false)
                  }}
                  onRemove={(id) => {
                    if (onDeleteNotification) onDeleteNotification(id)
                    else setNotifications(notifications.filter(x => x.id !== id))
                  }}
                />
              )
            })}
          </div>
          <div style={{ padding: '10px 14px', textAlign: 'center', borderTop: '1px solid var(--border)', flexShrink: 0 }}>
            <button onClick={() => { setPage('notifications'); setShowBell(false) }}
              style={{ fontSize: 12, color: 'var(--primary)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600 }}>
              View all notifications →
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
