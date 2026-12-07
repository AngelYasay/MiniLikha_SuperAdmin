import { displayName, initials } from '../account.js'

export default function UserMenu({ account, showUser, setShowUser, setShowBell, avatar, setPage, setConfirmLogout }) {
  const name = displayName(account)
  return (
    <div className="relative flex items-center gap-3 cursor-pointer" style={{ marginLeft: 4 }}
      onClick={e => { e.stopPropagation(); setShowUser(!showUser); setShowBell(false) }}>
      <div className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0 overflow-hidden"
        style={{ background: 'var(--primary)' }}>{avatar ? <img src={avatar} alt={name} className="w-full h-full object-cover" /> : initials(account)}</div>
      <div className="hidden sm:block" style={{ lineHeight: 1.3 }}>
        <div className="text-sm font-semibold">{name}</div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Super Admin</div>
      </div>

      {showUser && (
        <div className="dropdown-anim topbar-dropdown" style={{ position: 'absolute', top: 48, right: 0, width: 200, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, boxShadow: 'var(--shadow)', zIndex: 100 }} onClick={e => e.stopPropagation()}>
          <div className="flex items-center gap-3" style={{ padding: '12px 14px', borderBottom: '1px solid var(--border)' }}>
            <div className="w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0 overflow-hidden" style={{ background: 'var(--primary)' }}>
              {avatar ? <img src={avatar} alt="" className="w-full h-full object-cover" /> : initials(account)}
            </div>
            <div style={{ minWidth: 0 }}>
            <div className="font-semibold text-sm truncate">{name}</div>
            <div className="truncate" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{account.email}</div>
            </div>
          </div>
          {[
            { label: 'Settings', action: () => { setPage('settings'); setShowUser(false) } },
            { label: 'Sign Out', action: () => { setShowUser(false); setConfirmLogout(true) }, danger: true },
          ].map(item => (
            <button key={item.label} onClick={item.action}
              className="flex w-full text-left"
              style={{ padding: '10px 14px', fontSize: 13, background: 'none', border: 'none', cursor: 'pointer', color: item.danger ? '#dc2626' : 'var(--text)', fontWeight: item.danger ? 500 : 400 }}
              onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
              onMouseLeave={e => e.currentTarget.style.background = 'none'}>
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
