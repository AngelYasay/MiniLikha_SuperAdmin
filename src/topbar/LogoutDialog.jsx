import { Portal } from '../utils.jsx'

export default function LogoutDialog({ onCancel, onConfirm }) {
  return (
    <Portal>
      <div className="modal-overlay" onClick={onCancel}>
        <div className="card" style={{ width: 'min(360px, 94vw)', textAlign: 'center' }} onClick={e => e.stopPropagation()}>
          <div className="mx-auto mb-3 flex items-center justify-center rounded-full" style={{ width: 52, height: 52, background: 'var(--primary-light)' }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
          </div>
          <h3 className="font-bold text-base mb-1">Sign out of MiniLikha?</h3>
          <p className="text-sm mb-5" style={{ color: 'var(--text-muted)' }}>You'll need to sign in again to manage your organizations.</p>
          <div className="flex gap-3 justify-center">
            <button className="btn-ghost" onClick={onCancel}>Cancel</button>
            <button className="btn-primary" onClick={() => { onConfirm() }}>Sign Out</button>
          </div>
        </div>
      </div>
    </Portal>
  )
}
