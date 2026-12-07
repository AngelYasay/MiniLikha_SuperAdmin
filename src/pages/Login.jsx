import { useState } from 'react'
import logo from '../assets/minilikha-logo.png'
import crafts from '../assets/login-crafts.png'
import { Portal } from '../utils.jsx'
import { SECURITY_QUESTIONS, defaultSecurityAnswers } from '../securityQuestions.js'
import { authApi } from '../api/auth.js'

export function EyeIcon({ visible }) {
  if (visible) return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
    </svg>
  )
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>
    </svg>
  )
}

export default function LoginPage({ onLogin }) {
  const [email, setEmail] = useState('')
  const [pass, setPass] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(false)
  const [recoveryOpen, setRecoveryOpen] = useState(false)
  const [recoveryStep, setRecoveryStep] = useState(1)
  const [recoveryEmail, setRecoveryEmail] = useState('')
  const [recoveryQuestions, setRecoveryQuestions] = useState(SECURITY_QUESTIONS)
  const [securityAnswers, setSecurityAnswers] = useState(defaultSecurityAnswers)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [recoveryError, setRecoveryError] = useState('')
  const [recoveryBusy, setRecoveryBusy] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setNotice('')
    setLoading(true)
    try {
      const cleanEmail = email.trim().toLowerCase()
      const data = await authApi.login(cleanEmail, pass)
      onLogin(data.user)
    } catch (err) {
      setError(err.message || 'Invalid email address or password.')
    } finally {
      setLoading(false)
    }
  }

  const openRecovery = () => {
    setRecoveryEmail(email)
    setRecoveryStep(1)
    setRecoveryQuestions(SECURITY_QUESTIONS)
    setSecurityAnswers(defaultSecurityAnswers())
    setNewPassword('')
    setConfirmPassword('')
    setRecoveryError('')
    setRecoveryOpen(true)
  }

  const closeRecovery = () => {
    setRecoveryOpen(false)
    setRecoveryError('')
  }

  const verifyRecoveryEmail = async (e) => {
    e.preventDefault()
    setRecoveryError('')
    setRecoveryBusy(true)
    try {
      const data = await authApi.getRecoveryQuestions(recoveryEmail.trim().toLowerCase())
      if (data?.questions?.length) {
        setRecoveryQuestions(data.questions)
        setSecurityAnswers(Object.fromEntries(data.questions.map(q => [q.id, ''])))
      }
      setRecoveryStep(2)
    } catch (err) {
      setRecoveryError(err.message || 'No MiniLikha admin account was found for that email address.')
    } finally {
      setRecoveryBusy(false)
    }
  }

  const verifySecurityAnswer = async (e) => {
    e.preventDefault()
    setRecoveryError('')
    setRecoveryBusy(true)
    try {
      await authApi.verifyRecoveryAnswers(recoveryEmail.trim().toLowerCase(), securityAnswers)
      setRecoveryStep(3)
    } catch (err) {
      setRecoveryError(err.message || 'One or more answers do not match our records. Please try again.')
    } finally {
      setRecoveryBusy(false)
    }
  }

  const resetPassword = async (e) => {
    e.preventDefault()
    setRecoveryError('')
    if (newPassword.length < 8) {
      setRecoveryError('Your new password must contain at least 8 characters.')
      return
    }
    if (newPassword !== confirmPassword) {
      setRecoveryError('The passwords do not match.')
      return
    }
    setRecoveryBusy(true)
    try {
      await authApi.resetPasswordWithRecovery(recoveryEmail.trim().toLowerCase(), securityAnswers, newPassword)
      setPass('')
      setNotice('Password reset successfully. You can now sign in with your new password.')
      closeRecovery()
    } catch (err) {
      setRecoveryError(err.message || 'Password could not be reset.')
    } finally {
      setRecoveryBusy(false)
    }
  }

  const year = new Date().getFullYear()

  return (
    <div className="min-h-screen flex items-center justify-center p-6 relative overflow-hidden" style={{ background: 'linear-gradient(150deg, color-mix(in srgb, var(--primary) 32%, var(--bg)), color-mix(in srgb, var(--primary-soft) 45%, var(--bg)))' }}>
      {/* Oversized monogram shapes, echoing the template backdrop */}
      <svg aria-hidden="true" className="absolute pointer-events-none" style={{ right: -80, top: -60, width: 520, opacity: 0.18 }} viewBox="0 0 100 100"><path d="M0 100 L0 0 L50 50 L100 0 L100 100 L80 100 L80 45 L50 75 L20 45 L20 100 Z" fill="#fff" /></svg>
      <svg aria-hidden="true" className="absolute pointer-events-none" style={{ left: -60, bottom: -120, width: 440, opacity: 0.14 }} viewBox="0 0 100 100"><path d="M0 100 L0 0 L50 50 L100 0 L100 100 L80 100 L80 45 L50 75 L20 45 L20 100 Z" fill="#fff" /></svg>

      <div className="relative w-full flex overflow-hidden" style={{ maxWidth: 1000, minHeight: 600, borderRadius: 28, boxShadow: '0 30px 70px rgba(61,26,36,0.18)', animation: 'pop-in 0.5s cubic-bezier(.2,.8,.3,1) both' }}>
        {/* Left: brand + illustration */}
        <div className="relative hidden md:block flex-shrink-0" style={{ width: '42%', background: 'var(--primary-light)' }}>
          <img src={crafts} alt="Handmade beads, crochet yarn and clay figurine" className="absolute inset-0 w-full h-full object-cover" style={{ objectPosition: 'center 65%' }} />
          <div className="absolute inset-x-0 top-0" style={{ height: '45%', background: 'linear-gradient(180deg, color-mix(in srgb, var(--primary-light) 92%, transparent) 35%, transparent)' }} />
          <div className="relative p-8 pr-14">
            <img src={logo} alt="MiniLikha" style={{ height: 64, objectFit: 'contain' }} />
            <p className="mt-8 text-xl font-semibold leading-snug" style={{ color: 'var(--text)', letterSpacing: '0.01em', maxWidth: 280 }}>
              Manage beads, crochet and clay creations — all in one place.
            </p>
          </div>
        </div>

        {/* Right: form panel overlapping the illustration with a rounded edge */}
        <div className="relative flex-1 flex flex-col md:-ml-8" style={{ background: 'var(--surface)', borderRadius: 28 }}>
          <div className="flex flex-wrap justify-between md:justify-end items-center gap-3 px-6 sm:px-8 pt-6 text-xs" style={{ color: 'var(--text-muted)' }}>
            <img src={logo} alt="MiniLikha" className="md:hidden flex-shrink-0" style={{ height: 38, width: 'auto' }} />
            <span className="text-right">Admin Management System</span>
          </div>

          <div className="flex-1 flex items-center justify-center px-8 py-10">
            <form onSubmit={handleSubmit} className="w-full" style={{ maxWidth: 360 }}>
              <h1 className="text-2xl font-extrabold" style={{ letterSpacing: '0.01em' }}>Welcome Back</h1>
              <p className="text-sm mt-1 mb-7" style={{ color: 'var(--text-muted)' }}>Sign in to manage your MiniLikha system.</p>

              <div className="flex items-center gap-3 mb-7 text-xs" style={{ color: 'var(--text-muted)' }}>
                <span className="flex-1 h-px" style={{ background: 'var(--border)' }} />— ADMIN ACCESS —<span className="flex-1 h-px" style={{ background: 'var(--border)' }} />
              </div>

              <label className="block text-xs font-medium mb-1" htmlFor="login-email" style={{ color: 'var(--text-muted)' }}>Email Address</label>
              <input id="login-email" className="line-input mb-6" value={email} onChange={e => setEmail(e.target.value)} placeholder="admin@minilikha.com" type="email" autoComplete="username" required />

              <label className="block text-xs font-medium mb-1" htmlFor="login-pass" style={{ color: 'var(--text-muted)' }}>Password</label>
              <div className="relative mb-4">
                <input id="login-pass" className="line-input" style={{ paddingRight: 30 }} value={pass} onChange={e => setPass(e.target.value)} type={showPass ? 'text' : 'password'} placeholder="••••••••••••" autoComplete="current-password" required />
                <button type="button" onClick={() => setShowPass(!showPass)} aria-label={showPass ? 'Hide password' : 'Show password'}
                  className="absolute right-0 top-1/2 -translate-y-1/2 flex" style={{ color: 'var(--text-muted)' }}>
                  <EyeIcon visible={showPass} />
                </button>
              </div>

              <div className="flex items-center justify-end text-xs mb-6">
                <button type="button" onClick={openRecovery} style={{ color: 'var(--primary)', fontWeight: 600 }}>Forgot Password?</button>
              </div>

              {notice && <div className="badge-success text-xs mb-3 rounded-lg px-3 py-2" role="status">{notice}</div>}
              {error && <p className="text-xs mb-3" role="alert" style={{ color: '#dc2626' }}>{error}</p>}

              <button type="submit" className="btn-primary w-full" style={{ padding: 12, fontSize: 14, fontWeight: 600, borderRadius: 10 }} disabled={loading}>
                {loading ? 'Signing in...' : 'Sign In'}
              </button>

              <p className="text-xs mt-6" style={{ color: 'var(--text-muted)' }}>
                Need an account? <span style={{ color: 'var(--primary)', fontWeight: 600 }}>Contact your Super Admin</span>
              </p>
            </form>
          </div>

          <div className="px-8 pb-5 text-xs" style={{ color: 'var(--text-muted)' }}>© {year} MiniLikha</div>
        </div>
      </div>

      {recoveryOpen && (
        <Portal>
          <div className="modal-overlay" onClick={closeRecovery}>
            <div className="card" role="dialog" aria-modal="true" aria-labelledby="recovery-title" style={{ width: 'min(430px, 94vw)' }} onClick={e => e.stopPropagation()}>
              <div className="flex items-start justify-between gap-4 mb-5">
                <div>
                  <div id="recovery-title" className="font-bold text-lg">Reset your password</div>
                  <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                    {recoveryStep === 1 && 'First, confirm the email address for your admin account.'}
                    {recoveryStep === 2 && 'Answer your five private security questions to verify your identity.'}
                    {recoveryStep === 3 && 'Create a new password for your MiniLikha account.'}
                  </p>
                </div>
                <button type="button" aria-label="Close password recovery" onClick={closeRecovery} className="text-xl leading-none" style={{ color: 'var(--text-muted)' }}>×</button>
              </div>

              <div className="flex items-center gap-2 mb-5" aria-label={`Password recovery step ${recoveryStep} of 3`}>
                {[1, 2, 3].map(step => (
                  <div key={step} className="h-1.5 flex-1 rounded-full" style={{ background: step <= recoveryStep ? 'var(--primary)' : 'var(--primary-light)' }} />
                ))}
              </div>

              {recoveryStep === 1 && (
                <form onSubmit={verifyRecoveryEmail}>
                  <label className="block text-sm font-medium mb-1.5" htmlFor="recovery-email">Email Address</label>
                  <input id="recovery-email" type="email" value={recoveryEmail} onChange={e => setRecoveryEmail(e.target.value)} autoFocus required />
                  {recoveryError && <p className="text-xs mt-2" style={{ color: '#dc2626' }}>{recoveryError}</p>}
                  <div className="flex justify-end gap-2 mt-5">
                    <button type="button" className="btn-ghost" onClick={closeRecovery}>Cancel</button>
                    <button type="submit" className="btn-primary" disabled={recoveryBusy}>{recoveryBusy ? 'Checking...' : 'Continue'}</button>
                  </div>
                </form>
              )}

              {recoveryStep === 2 && (
                <form onSubmit={verifySecurityAnswer}>
                  <div className="grid gap-3 max-h-80 overflow-y-auto pr-1">
                    {recoveryQuestions.map((item, index) => (
                      <div key={item.id}>
                        <label className="block text-xs font-medium mb-1.5" htmlFor={`security-answer-${item.id}`}>
                          {index + 1}. {item.question}
                        </label>
                        <input
                          id={`security-answer-${item.id}`}
                          value={securityAnswers[item.id] || ''}
                          onChange={e => setSecurityAnswers({ ...securityAnswers, [item.id]: e.target.value })}
                          autoComplete="off"
                          autoFocus={index === 0}
                          required
                        />
                      </div>
                    ))}
                  </div>
                  <p className="text-xs mt-3" style={{ color: 'var(--text-muted)' }}>Answers are not case-sensitive.</p>
                  {recoveryError && <p className="text-xs mt-2" style={{ color: '#dc2626' }}>{recoveryError}</p>}
                  <div className="flex justify-between gap-2 mt-5">
                    <button type="button" className="btn-ghost" onClick={() => { setRecoveryError(''); setRecoveryStep(1) }}>Back</button>
                    <button type="submit" className="btn-primary" disabled={recoveryBusy}>{recoveryBusy ? 'Verifying...' : 'Verify Answer'}</button>
                  </div>
                </form>
              )}

              {recoveryStep === 3 && (
                <form onSubmit={resetPassword}>
                  <div className="mb-3">
                    <label className="block text-sm font-medium mb-1.5" htmlFor="new-password">New Password</label>
                    <input id="new-password" type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} minLength={8} autoFocus required />
                    <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>Use at least 8 characters.</p>
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-1.5" htmlFor="confirm-password">Confirm New Password</label>
                    <input id="confirm-password" type="password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} minLength={8} required />
                  </div>
                  {recoveryError && <p className="text-xs mt-2" style={{ color: '#dc2626' }}>{recoveryError}</p>}
                  <div className="flex justify-between gap-2 mt-5">
                    <button type="button" className="btn-ghost" onClick={() => { setRecoveryError(''); setRecoveryStep(2) }}>Back</button>
                    <button type="submit" className="btn-primary" disabled={recoveryBusy}>{recoveryBusy ? 'Saving...' : 'Reset Password'}</button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </Portal>
      )}
    </div>
  )
}
