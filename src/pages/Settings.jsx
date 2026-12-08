import { useEffect, useRef, useState } from 'react'
import { EyeIcon } from './Login.jsx'
import { SECURITY_QUESTIONS } from '../securityQuestions.js'
import { THEMES, applyTheme, getThemeId, SURFACES, applySurface, getSurface } from '../theme.js'
import { displayName, initials } from '../account.js'
import { authApi } from '../api/auth.js'
import { settingsApi, uploadsApi } from '../api/resources.js'
import { useSwipeToDelete } from '../utils.jsx'
import { formatDateTime, getBusinessForScope, saveSystemSettings, useAppSettings } from '../settings.js'

function ActivityLogRow({ log, fallbackUser, settings, onDelete }) {
  const { offsetX, swiping, handlers } = useSwipeToDelete(() => onDelete?.(log.id))
  return (
    <tr
      {...handlers}
      style={{
        transform: offsetX ? `translateX(${offsetX}px)` : undefined,
        transition: swiping ? 'none' : 'transform 0.2s ease',
        background: offsetX < -40 ? 'color-mix(in srgb, #dc2626 12%, transparent)' : undefined,
        touchAction: 'pan-y',
        userSelect: swiping ? 'none' : undefined,
      }}
    >
      <td className="text-xs whitespace-nowrap">{formatDateTime(log.createdAt || log.time, settings)}</td>
      <td className="text-xs">{log.user || fallbackUser}</td>
      <td><span className="text-xs px-2 py-0.5 rounded-full text-white" style={{ background: log.color || 'var(--primary)' }}>{log.action}</span></td>
      <td className="text-xs">{log.detail}</td>
      <td style={{ textAlign: 'right', width: 44 }}>
        <button
          type="button"
          title="Delete activity log"
          aria-label="Delete activity log"
          onClick={() => onDelete?.(log.id)}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 14, lineHeight: 1, padding: '2px 4px' }}
        >✕</button>
      </td>
    </tr>
  )
}

export default function Settings({ toast, orgs = [], avatar: avatarProp, setAvatar: setAvatarProp, account, setAccount, appSettings = {}, onSaveBusiness, onSaveSystem, activityLogs = [], onDeleteActivityLog, onDeleteAllActivityLogs }) {
  const [localAvatar, setLocalAvatar] = useState('')
  const avatar = typeof setAvatarProp === 'function' ? avatarProp : localAvatar
  const setAvatar = typeof setAvatarProp === 'function' ? setAvatarProp : setLocalAvatar
  const [tab, setTab] = useState('profile')
  const [saving, setSaving] = useState(false)

  const handleAvatar = async (file) => {
    if (!file) return
    if (!file.type.startsWith('image/')) { toast({ msg: 'Please choose an image file.', type: 'error' }); return }
    if (file.size > 5 * 1024 * 1024) { toast({ msg: 'Image must be 5 MB or smaller.', type: 'error' }); return }
    try {
      const { url } = await uploadsApi.uploadImage(file, 'admin-avatars')
      await settingsApi.updateProfile({ avatarUrl: url })
      setAvatar(url)
      setAccount(prev => ({ ...prev, avatarUrl: url }))
      toast({ msg: 'Profile photo updated.', type: 'success' })
    } catch (err) {
      toast({ msg: err.message || 'Could not upload profile photo.', type: 'error' })
    }
  }

  const removeAvatar = async () => {
    try {
      await settingsApi.updateProfile({ avatarUrl: '' })
      setAvatar('')
      setAccount(prev => ({ ...prev, avatarUrl: '' }))
      toast({ msg: 'Profile photo removed.', type: 'success' })
    } catch (err) {
      toast({ msg: err.message || 'Could not remove photo.', type: 'error' })
    }
  }

  const liveSettings = useAppSettings()
  const activeSettings = appSettings && Object.keys(appSettings).length ? appSettings : liveSettings
  const [scope, setScope] = useState('All Organizations')
  const scopedOrg = orgs.find(o => o.name === scope)
  const initialScoped = getBusinessForScope(activeSettings, scope, scopedOrg)
  const [biz, setBiz] = useState({
    company: initialScoped.company,
    tin: initialScoped.tin,
    email: initialScoped.email,
    phone: initialScoped.phone,
    address: initialScoped.address,
  })
  const [prefs, setPrefs] = useState({
    landing: activeSettings.landing || 'Dashboard',
    invoicePrefix: initialScoped.invoicePrefix || 'ML-INV-',
    taxRate: initialScoped.taxRate || '12',
    session: activeSettings.session || '30 minutes',
  })
  const setPref = (k) => (e) => setPrefs({ ...prefs, [k]: e.target.value })
  const [profile, setProfile] = useState({ ...account, currentPass: '', newPass: '', confirmPass: '' })
  const [visiblePasswords, setVisiblePasswords] = useState({})
  const [securityQuestions, setSecurityQuestions] = useState(SECURITY_QUESTIONS)
  const [securityAnswers, setSecurityAnswers] = useState(() => Object.fromEntries(SECURITY_QUESTIONS.map(q => [q.id, ''])))
  const [hiddenAnswers, setHiddenAnswers] = useState({})
  const [requiresSecuritySetup, setRequiresSecuritySetup] = useState(false)
  const [loadingSecurity, setLoadingSecurity] = useState(true)
  const [savingSecurity, setSavingSecurity] = useState(false)
  const [themeId, setThemeId] = useState(getThemeId)
  const [surface, setSurface] = useState(getSurface)

  useEffect(() => {
    let active = true
    setLoadingSecurity(true)
    settingsApi.getSecurityAnswers()
      .then(data => {
        if (!active) return
        if (data?.questions?.length) {
          setSecurityQuestions(data.questions.map(q => ({ id: q.id, question: q.question })))
          setSecurityAnswers(Object.fromEntries(data.questions.map(q => [q.id, q.answer || ''])))
          setRequiresSecuritySetup(Boolean(data.requiresSetup || data.questions.some(q => !String(q.answer || '').trim())))
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingSecurity(false)
      })
    return () => { active = false }
  }, [])

  useEffect(() => {
    setProfile(prev => ({ ...prev, firstName: account.firstName || '', lastName: account.lastName || '', email: account.email || '', phone: account.phone || '' }))
  }, [account.firstName, account.lastName, account.email, account.phone])

  const lastSyncKeyRef = useRef('')
  useEffect(() => {
    const nextOrg = orgs.find(o => o.name === scope)
    const orgSig = nextOrg ? `${nextOrg.name}|${nextOrg.email}|${nextOrg.phone}|${nextOrg.address}|${nextOrg.tax}|${nextOrg.threshold}` : ''
    const nextSyncKey = `${scope}::${orgSig}::${JSON.stringify(appSettings)}`
    if (lastSyncKeyRef.current === nextSyncKey) return
    lastSyncKeyRef.current = nextSyncKey

    const scopedBiz = getBusinessForScope(appSettings, scope, nextOrg)
    setBiz({
      company: scopedBiz.company,
      tin: scopedBiz.tin,
      email: scopedBiz.email,
      phone: scopedBiz.phone,
      address: scopedBiz.address,
    })
    setPrefs({
      landing: appSettings.landing || 'Dashboard',
      invoicePrefix: scopedBiz.invoicePrefix || 'ML-INV-',
      taxRate: scopedBiz.taxRate || '12',
      session: appSettings.session || '30 minutes',
    })
    setEmailNotif(appSettings.emailNotif ?? false)
    setLowStock(appSettings.lowStock ?? true)
    setTimezone(appSettings.timezone || 'GMT+8 Manila')
  }, [appSettings, scope, orgs])

  const chooseSurface = async (s) => {
    const next = applySurface(s.id)
    setSurface(next)
    toast({ msg: `${s.name} style applied.`, type: 'success' })
    try {
      if (onSaveSystem) await onSaveSystem({ surface: next })
      else await saveSystemSettings({ surface: next })
    } catch {}
  }

  const chooseTheme = async (t) => {
    const next = applyTheme(t.id)
    setThemeId(next)
    toast({ msg: `${t.name} theme applied.`, type: 'success' })
    try {
      if (onSaveSystem) await onSaveSystem({ themeId: next })
      else await saveSystemSettings({ themeId: next })
    } catch {}
  }

  const [emailNotif, setEmailNotif] = useState(appSettings.emailNotif ?? false)
  const [lowStock, setLowStock] = useState(appSettings.lowStock ?? true)
  const [timezone, setTimezone] = useState(appSettings.timezone || 'GMT+8 Manila')

  const saveProfile = async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((profile.email || '').trim())) {
      toast({ msg: 'Please enter a valid email address.', type: 'error' }); return
    }
    const changingPass = profile.currentPass || profile.newPass || profile.confirmPass
    if (changingPass) {
      if (!profile.currentPass) { toast({ msg: 'Please enter your current password.', type: 'error' }); return }
      if (profile.newPass.length < 8) { toast({ msg: 'New password must contain at least 8 characters.', type: 'error' }); return }
      if (profile.newPass !== profile.confirmPass) { toast({ msg: 'New passwords do not match.', type: 'error' }); return }
    }
    setSaving(true)
    try {
      if (changingPass) {
        await authApi.changePassword(profile.currentPass, profile.newPass)
      }
      const { profile: saved } = await settingsApi.updateProfile({
        firstName: profile.firstName || '',
        lastName: profile.lastName || '',
        email: profile.email.trim().toLowerCase(),
        phone: profile.phone || '',
      })
      setAccount(saved)
      setProfile({ ...saved, currentPass: '', newPass: '', confirmPass: '' })
      toast({ msg: changingPass ? 'Profile and password saved. Use these details next time you sign in.' : 'Profile saved. Use this email next time you sign in.', type: 'success' })
    } catch (err) {
      toast({ msg: err.message || 'Your profile could not be saved.', type: 'error' })
    } finally {
      setSaving(false)
    }
  }

  const saveSystem = async () => {
    try {
      await onSaveSystem?.({ landing: prefs.landing, session: prefs.session, timezone, emailNotif, lowStock, themeId, surface })
      toast({ msg: 'System settings saved.', type: 'success' })
    } catch (err) {
      toast({ msg: err.message || 'Failed to save system settings.', type: 'error' })
    }
  }

  const saveBusiness = async () => {
    try {
      await onSaveBusiness?.({ scope, biz, invoicePrefix: prefs.invoicePrefix, taxRate: prefs.taxRate })
      toast({ msg: `Business details saved for ${scope}.`, type: 'success' })
    } catch (err) {
      toast({ msg: err.message || 'Failed to save business details.', type: 'error' })
    }
  }

  const saveRecoveryAnswers = async () => {
    if (securityQuestions.some(item => !item.question.trim())) {
      toast({ msg: 'Please complete all five security questions.', type: 'error' })
      return
    }
    if (securityQuestions.some(item => !String(securityAnswers[item.id] || '').trim())) {
      toast({ msg: 'Please enter an answer for all five security questions.', type: 'error' })
      return
    }
    setSavingSecurity(true)
    try {
      const payload = securityQuestions.map(item => ({
        id: item.id,
        question: item.question.trim(),
        answer: String(securityAnswers[item.id] || '').trim(),
      }))
      await settingsApi.updateSecurityQuestions(payload)
      setSecurityQuestions(payload.map(item => ({ id: item.id, question: item.question })))
      setSecurityAnswers(Object.fromEntries(payload.map(item => [item.id, item.answer])))
      setRequiresSecuritySetup(false)
      toast({ msg: 'Security questions and answers saved successfully.', type: 'success' })
    } catch (err) {
      toast({ msg: err.message || 'Security answers could not be saved.', type: 'error' })
    } finally {
      setSavingSecurity(false)
    }
  }

  return (
    <div>
      <h1 className="text-xl font-bold mb-5">Profile & System Settings</h1>

      <div className="settings-tabs mb-5" role="tablist">
        {[
          ['profile', 'My Profile'], ['business', 'Business Details'], ['system', 'System Preferences'],
          ['activity', 'Activity Logs']
        ].map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      <div key={tab} className="page-enter">
      {tab === 'profile' && <div className="grid gap-5 settings-profile-grid">
        <div className="card text-center" style={{ padding: '32px 24px' }}>
            <div className="relative mx-auto mb-2" style={{ width: 132, height: 132 }}>
              <label className="avatar-upload" title="Change profile photo"
                onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); handleAvatar(e.dataTransfer.files[0]) }}>
                {avatar ? <img src={avatar} alt="Profile" /> : <span>{initials(account)}</span>}
                <span className="avatar-overlay">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
                </span>
                <input type="file" accept="image/*" style={{ display: 'none' }} onChange={e => handleAvatar(e.target.files[0])} />
              </label>
            </div>
            <div className="flex justify-center gap-3 mb-2 text-xs">
              <label className="cursor-pointer font-semibold" style={{ color: 'var(--primary)' }}>
                {avatar ? 'Change photo' : 'Upload photo'}
                <input type="file" accept="image/*" style={{ display: 'none' }} onChange={e => handleAvatar(e.target.files[0])} />
              </label>
              {avatar && <button className="font-semibold" style={{ color: '#dc2626' }} onClick={removeAvatar}>Remove</button>}
            </div>
            <div className="text-xs mb-2" style={{ color: 'var(--text-muted)' }}>JPG or PNG, up to 5 MB</div>
            <div className="font-semibold">{displayName(account)}</div>
            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>{account.email}</div>
            <span className="text-xs badge-critical px-2 py-0.5 rounded-full inline-block mt-1">Super Admin</span>

          <div className="mt-4 pt-4 text-left" style={{ borderTop: '1px solid var(--border)' }}>
            {[['Role', 'Super Admin'], ['Access', 'All organizations']].map(([k, v]) => (
              <div key={k} className="flex justify-between text-xs py-1.5">
                <span style={{ color: 'var(--text-muted)' }}>{k}</span><span className="font-medium">{v}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="card" style={{ padding: 28 }}>
          <div className="font-semibold text-sm mb-1">Personal Information</div>
          <div className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>Update the name and contact details shown across the admin console. Your email address is also your sign-in email.</div>
          <div className="grid grid-cols-2 gap-4 mb-6">
            {[
              { label: 'First Name', key: 'firstName', placeholder: 'First name' }, { label: 'Last Name', key: 'lastName', placeholder: 'Last name' },
              { label: 'Email Address', key: 'email', type: 'email', placeholder: 'you@example.com' }, { label: 'Contact Number', key: 'phone', type: 'tel', placeholder: '+63 900 000 0000' },
            ].map(f => (
              <div key={f.key}>
                <label className="block text-xs mb-1 font-medium">{f.label}</label>
                <input type={f.type || 'text'} value={profile[f.key] || ''} placeholder={f.placeholder} onChange={e => setProfile({ ...profile, [f.key]: e.target.value })} />
              </div>
            ))}
          </div>
          <div className="font-semibold text-sm mb-1 pt-5" style={{ borderTop: '1px solid var(--border)' }}>Change Password</div>
          <div className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>Leave blank to keep your current password.</div>
          <div className="grid grid-cols-3 gap-4">
            {[
              { label: 'Current Password', key: 'currentPass' }, { label: 'New Password', key: 'newPass' }, { label: 'Confirm Password', key: 'confirmPass' },
            ].map(f => (
              <div key={f.key}>
                <label className="block text-xs mb-1 font-medium">{f.label}</label>
                <div className="relative">
                  <input
                    className="pr-10"
                    type={visiblePasswords[f.key] ? 'text' : 'password'}
                    value={profile[f.key]}
                    onChange={e => setProfile({ ...profile, [f.key]: e.target.value })}
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    className="absolute right-3 top-1/2 -translate-y-1/2"
                    style={{ color: 'var(--text-muted)' }}
                    aria-label={`${visiblePasswords[f.key] ? 'Hide' : 'Show'} ${f.label.toLowerCase()}`}
                    onClick={() => setVisiblePasswords({ ...visiblePasswords, [f.key]: !visiblePasswords[f.key] })}
                  >
                    <EyeIcon visible={visiblePasswords[f.key]} />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="flex justify-end mt-6">
            <button className="btn-primary" disabled={saving} onClick={saveProfile}>{saving ? 'Saving...' : 'Save Account Changes'}</button>
          </div>
        </div>
        <div className="card" style={{ gridColumn: '1 / -1', padding: 28 }}>
          <div className="flex items-start justify-between gap-4 mb-4">
            <div>
              <div className="font-semibold text-sm mb-1">Security Questions</div>
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                These five answers are required when resetting a forgotten password. Edit any row and save to update.
              </div>
            </div>
            <span className="badge-bead text-xs px-2 py-1 rounded-full whitespace-nowrap">{securityQuestions.length} questions</span>
          </div>
          {!loadingSecurity && (requiresSecuritySetup || securityQuestions.some(q => !String(securityAnswers[q.id] || '').trim())) && (
            <div className="sec-notice" role="status">
              Existing hashed answers cannot be recovered. Please enter your security answers below once and save.
            </div>
          )}
          <div className="sec-list">
            <div className="sec-head">
              <span>#</span>
              <span>Question</span>
              <span>Answer</span>
              <span></span>
            </div>
            {securityQuestions.map((item, index) => {
              const isHidden = Boolean(hiddenAnswers[item.id])
              return (
                <div key={item.id} className="sec-row">
                  <span className="sec-num">{index + 1}</span>
                  <input
                    id={`settings-question-${item.id}`}
                    className="sec-row-q"
                    aria-label={`Security question ${index + 1}`}
                    value={item.question}
                    onChange={e => setSecurityQuestions(securityQuestions.map(question =>
                      question.id === item.id ? { ...question, question: e.target.value } : question
                    ))}
                    placeholder="Enter your private security question"
                  />
                  <input
                    id={`settings-answer-${item.id}`}
                    className="sec-row-a"
                    aria-label={`Security answer ${index + 1}`}
                    type={isHidden ? 'password' : 'text'}
                    value={securityAnswers[item.id] || ''}
                    placeholder={loadingSecurity ? 'Loading...' : 'Enter answer'}
                    autoComplete="off"
                    onChange={e => setSecurityAnswers({ ...securityAnswers, [item.id]: e.target.value })}
                  />
                  <button
                    type="button"
                    className="sec-eye"
                    aria-label={`${isHidden ? 'Show' : 'Hide'} answer ${index + 1}`}
                    onClick={() => setHiddenAnswers(prev => ({ ...prev, [item.id]: !prev[item.id] }))}
                  >
                    <EyeIcon visible={!isHidden} />
                  </button>
                </div>
              )
            })}
          </div>
          <div className="flex justify-end mt-5">
            <button className="btn-primary" disabled={savingSecurity} onClick={saveRecoveryAnswers}>
              {savingSecurity ? 'Saving...' : 'Save Security Questions'}
            </button>
          </div>
        </div>
      </div>}
      {tab === 'activity' && <>
          <div className="card">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="font-semibold text-sm">Recent Admin Activity Logs</div>
              {activityLogs.length > 0 && (
                <button
                  type="button"
                  className="btn-ghost text-xs"
                  style={{ padding: '4px 12px', color: '#dc2626' }}
                  onClick={() => onDeleteAllActivityLogs?.()}
                >
                  Delete all
                </button>
              )}
            </div>
            <table>
              <thead><tr><th>TIME</th><th>USER</th><th>ACTION</th><th>DETAILS</th><th style={{ textAlign: 'right', width: 44 }}></th></tr></thead>
              <tbody>
                {activityLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                      No activity logs yet.
                    </td>
                  </tr>
                ) : activityLogs.map((log, i) => (
                  <ActivityLogRow
                    key={log.id || i}
                    log={log}
                    fallbackUser={displayName(account)}
                    settings={activeSettings}
                    onDelete={onDeleteActivityLog}
                  />
                ))}
              </tbody>
            </table>
          </div>

      </>}
      {tab === 'business' && <>
          <div className="card">
            <div className="flex flex-wrap justify-between items-start mb-3 gap-4">
              <div>
                <div className="font-semibold text-sm">Business Details</div>
                <div className="text-xs" style={{ color: 'var(--text-muted)' }}>Shown on invoices, receipts and exported reports.</div>
              </div>
              <div style={{ width: 'min(220px, 100%)' }}>
                <label className="block text-xs mb-0.5 font-medium">Apply settings to</label>
                <select style={{ fontSize: 13 }} value={scope} onChange={e => {
                  const val = e.target.value
                  setScope(val)
                  const o = orgs.find(x => x.name === val)
                  const scopedBiz = getBusinessForScope(activeSettings, val, o)
                  setBiz({
                    company: scopedBiz.company,
                    tin: scopedBiz.tin,
                    email: scopedBiz.email,
                    phone: scopedBiz.phone,
                    address: scopedBiz.address,
                  })
                  setPrefs(p => ({ ...p, invoicePrefix: scopedBiz.invoicePrefix, taxRate: scopedBiz.taxRate }))
                }}>
                  <option>All Organizations</option>
                  {orgs.map(o => <option key={o.id}>{o.name}</option>)}
                </select>
              </div>
            </div>
            {scopedOrg && (
              <div className="flex items-center gap-3 mb-3 p-3 rounded-lg" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
                {scopedOrg.cover && <img src={scopedOrg.cover} alt="" style={{ width: 44, height: 44, borderRadius: 10, objectFit: 'cover' }} />}
                <div className="text-xs min-w-0" style={{ lineHeight: 1.5, overflowWrap: 'anywhere' }}>
                  <div className="font-semibold text-sm">{scopedOrg.name} <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>· {scopedOrg.code}</span></div>
                  <div style={{ color: 'var(--text-muted)' }}>{scopedOrg.email} · {scopedOrg.phone} · {scopedOrg.address}</div>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              {[
                { label: 'Registered Company Name', key: 'company' }, { label: 'TIN', key: 'tin' },
                { label: 'Business Email', key: 'email', type: 'email' }, { label: 'Business Phone', key: 'phone', type: 'tel' },
                { label: 'Business Address', key: 'address', span: 2 },
              ].map(f => (
                <div key={f.key} className={f.span === 2 ? 'col-span-2' : ''}>
                  <label className="block text-xs mb-0.5 font-medium">{f.label}</label>
                  <input type={f.type || 'text'} style={{ fontSize: 13 }} value={biz[f.key]} onChange={e => setBiz({ ...biz, [f.key]: e.target.value })} />
                </div>
              ))}
            </div>
            <div className="text-xs font-semibold mt-4 mb-2 uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>Sales & Inventory Rules</div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs mb-0.5 font-medium">Invoice Prefix</label>
                <input style={{ fontSize: 13 }} value={prefs.invoicePrefix} onChange={setPref('invoicePrefix')} />
              </div>
              <div>
                <label className="block text-xs mb-0.5 font-medium">VAT Rate</label>
                <select style={{ fontSize: 13 }} value={prefs.taxRate} onChange={setPref('taxRate')}>
                  <option value="0">0% (VAT-exempt)</option><option value="3">3% (Percentage tax)</option><option value="12">12% (Standard VAT)</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end mt-4">
              <button className="btn-primary" style={{ padding: '6px 16px', fontSize: 13 }}
                onClick={saveBusiness}>Save Business Details</button>
            </div>
          </div>

      </>}
      {tab === 'system' && <>
          <div className="card mb-4">
            <div className="font-semibold text-sm mb-1">System Color Theme</div>
            <div className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>Choose a color scheme. It applies instantly to the whole system and is remembered on this browser.</div>
            <div className="grid grid-cols-6 gap-3" role="radiogroup" aria-label="System color theme">
              {THEMES.map(t => {
                const active = t.id === themeId
                return (
                  <button key={t.id} type="button" role="radio" aria-checked={active} onClick={() => chooseTheme(t)}
                    className="rounded-xl p-3 text-left transition-all"
                    style={{ border: `2px solid ${active ? t.vars.primary : 'var(--border)'}`, background: t.vars.bg, boxShadow: active ? `0 0 0 3px ${t.vars['primary-light']}` : 'none' }}>
                    <div className="flex gap-1 mb-2">
                      {[t.vars.primary, t.vars['primary-soft'], t.vars.border, t.vars.text].map((c, i) => (
                        <span key={i} className="h-6 flex-1 rounded-md" style={{ background: c }} />
                      ))}
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold" style={{ color: t.vars.text }}>{t.name}</span>
                      {active && <span className="text-xs font-bold" style={{ color: t.vars.primary }}>✓</span>}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
          <div className="card mb-4">
            <div className="font-semibold text-sm mb-1">Surface Style</div>
            <div className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>Change how panels, cards and navigation look. Works with every color theme.</div>
            <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Surface style" style={{ maxWidth: 560 }}>
              {SURFACES.map(s => {
                const active = s.id === surface
                const glass = s.id === 'glass'
                return (
                  <button key={s.id} type="button" role="radio" aria-checked={active} onClick={() => chooseSurface(s)}
                    className="rounded-xl p-3 text-left transition-all"
                    style={{ border: `2px solid ${active ? 'var(--primary)' : 'var(--border)'}`, boxShadow: active ? '0 0 0 3px var(--primary-light)' : 'none', background: 'var(--surface)' }}>
                    <div className="surface-preview mb-3" data-kind={s.id} aria-hidden="true">
                      {glass && <><span className="sp-blob a" /><span className="sp-blob b" /></>}
                      <span className="sp-panel"><span className="sp-line" /><span className="sp-line short" /></span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">{s.name}</span>
                      {active && <span className="text-xs font-bold" style={{ color: 'var(--primary)' }}>✓</span>}
                    </div>
                    <div className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{s.desc}</div>
                  </button>
                )
              })}
            </div>
          </div>
          <div className="card">
            <div className="font-semibold text-sm mb-3">System Settings</div>
            <div className="grid grid-cols-2 gap-6">
              <div>
                <div className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>General</div>
                <div className="mb-2">
                  <label className="block text-xs mb-0.5 font-medium">Default Landing Page</label>
                  <select style={{ fontSize: 13 }} value={prefs.landing} onChange={setPref('landing')}>
                    {['Dashboard', 'Products', 'Inventory', 'Transactions', 'Reports'].map(p => <option key={p}>{p}</option>)}
                  </select>
                </div>
                <div className="mb-2">
                  <label className="block text-xs mb-0.5 font-medium">Session Timeout</label>
                  <select style={{ fontSize: 13 }} value={prefs.session} onChange={setPref('session')}>
                    {['15 minutes', '30 minutes', '1 hour', '4 hours'].map(p => <option key={p}>{p}</option>)}
                  </select>
                </div>
                <div className="mb-3">
                  <label className="block text-xs mb-0.5 font-medium">Timezone</label>
                  <select style={{ fontSize: 13 }} value={timezone} onChange={e => setTimezone(e.target.value)}>
                    <option>GMT+8 Manila</option><option>GMT+9 Tokyo</option><option>GMT+0 UTC</option><option>GMT-8 Los Angeles</option>
                  </select>
                </div>
                <button className="btn-primary" style={{ padding: '6px 16px', fontSize: 13 }} onClick={saveSystem}>Save Settings</button>
              </div>
              <div>
                <div className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>Notifications</div>
                {[
                  { label: 'Email notifications', sub: 'Updates and system alerts', val: emailNotif, set: setEmailNotif },
                  { label: 'Low stock alerts', sub: 'Notify on inventory threshold breach', val: lowStock, set: setLowStock },
                ].map(n => (
                  <div key={n.label} className="flex justify-between items-start mb-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium">{n.label}</div>
                      <div className="text-xs" style={{ color: 'var(--text-muted)' }}>{n.sub}</div>
                    </div>
                    <label className="toggle flex-shrink-0 ml-2">
                      <input type="checkbox" checked={n.val} onChange={e => n.set(e.target.checked)} />
                      <span className="toggle-slider" />
                    </label>
                  </div>
                ))}
              </div>
            </div>
          </div>

      </>}
      </div>
    </div>
  )
}
