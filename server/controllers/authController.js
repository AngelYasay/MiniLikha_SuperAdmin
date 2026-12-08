import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { ensureSupabase } from '../lib/supabase.js'
import {
  getFirstInternalAdminUser,
  getInternalAdminUserByEmail,
  getInternalAdminUserById,
  updateInternalAdminUserById,
} from '../lib/internalDb.js'
import { broadcastChange } from '../lib/realtime.js'
import { getConfiguredSessionTimeoutSec, registerSession, revokeSession, signToken } from '../middleware/auth.js'
import { compareNormalizedAnswer, decryptSecurityAnswer } from '../lib/securityCrypto.js'
import { checkRecoveryRateLimit, clearRecoveryFailures, recordRecoveryFailure } from '../lib/recoveryRateLimit.js'
import { mapAdmin } from '../utils/mappers.js'
import { logActivity, writeAuditLog } from '../utils/helpers.js'

function sortSecurityQuestions(raw) {
  return (Array.isArray(raw) ? raw : [])
    .slice()
    .sort((a, b) => Number(a?.sort_order || 0) - Number(b?.sort_order || 0))
}

export async function login(req, res, next) {
  try {
    const supabase = ensureSupabase()
    const { email, password } = req.validated
    const cleanEmail = email.trim().toLowerCase()

    const user = await getInternalAdminUserByEmail(cleanEmail)
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid email address or password.' })
    }

    const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Admin'
    const ttlSec = await getConfiguredSessionTimeoutSec()
    const nowIso = new Date().toISOString()
    const sid = randomUUID()
    registerSession(sid, ttlSec)

    const token = signToken({ sub: user.id, email: user.email, name, role: user.role, sid }, ttlSec)
    supabase.from('staff').update({ last_login: nowIso }).ilike('email', user.email).then(({ error: stErr }) => {
      if (!stErr) broadcastChange('staff', 'UPDATE', { updatedBy: name })
    }).catch(() => {})
    await logActivity(supabase, name, 'Global Login', `Signed in as ${user.email}`, '#6b7280')

    res.json({ token, user: mapAdmin(user), sessionTimeoutSec: ttlSec })
  } catch (err) {
    next(err)
  }
}

export async function logout(req, res) {
  try {
    const header = req.headers.authorization || ''
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null
    if (token && process.env.JWT_SECRET) {
      const decoded = jwt.verify(token, process.env.JWT_SECRET)
      if (decoded?.sid) {
        revokeSession(decoded.sid)
      }
    }
  } catch {}
  res.json({ ok: true })
}

export async function me(req, res, next) {
  try {
    const user = await getInternalAdminUserById(req.user.sub)
    if (!user) return res.status(404).json({ error: 'Admin user not found.' })
    res.json({ user: mapAdmin(user) })
  } catch (err) {
    next(err)
  }
}

export async function changePassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.validated

    const user = await getInternalAdminUserById(req.user.sub)
    if (!user) return res.status(404).json({ error: 'Admin user not found.' })

    const ok = await bcrypt.compare(currentPassword, user.password_hash)
    if (!ok) return res.status(400).json({ error: 'Current password is incorrect.' })

    const password_hash = await bcrypt.hash(newPassword, 10)
    await updateInternalAdminUserById(user.id, { password_hash })

    const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Admin'
    await logActivity(null, name, 'Password Changed', 'Admin password updated', '#f59e0b')
    await writeAuditLog({ actor: user.email, tableName: 'admin_users', recordId: user.id, action: 'UPDATE', newValues: { passwordChanged: true } })

    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}

export async function getPublicSecurityQuestions(req, res, next) {
  try {
    const email = String(req.query.email || '').trim().toLowerCase()
    let user = null
    if (email) {
      user = await getInternalAdminUserByEmail(email)
      if (!user) return res.status(404).json({ error: 'No MiniLikha admin account was found for that email address.' })
    } else {
      user = await getFirstInternalAdminUser()
    }

    const questions = sortSecurityQuestions(user?.security_questions)
    res.json({
      questions: questions.map(q => ({ id: q.id, question: q.question })),
    })
  } catch (err) {
    next(err)
  }
}

async function verifyAnswersForEmail(req, res, cleanEmail, answers) {
  const limit = await checkRecoveryRateLimit(req, cleanEmail)
  if (limit.blocked) {
    res.set('Retry-After', String(limit.retryAfterSec))
    res.status(429).json({ error: limit.error, retryAfterSec: limit.retryAfterSec })
    return { ok: false }
  }

  const user = await getInternalAdminUserByEmail(cleanEmail)
  if (!user) {
    res.status(404).json({ error: 'No MiniLikha admin account was found for that email address.' })
    return { ok: false }
  }

  const questions = sortSecurityQuestions(user.security_questions)
  const decryptedList = questions.map(q => ({
    key: q.id,
    decrypted: decryptSecurityAnswer(q.answer_encrypted),
  }))

  if (decryptedList.length === 0 || decryptedList.some(item => !item.decrypted)) {
    res.status(400).json({ error: 'Security questions have not been configured yet. Please contact an administrator.' })
    return { ok: false }
  }

  let allMatch = true
  for (const item of decryptedList) {
    if (!compareNormalizedAnswer(answers?.[item.key] || '', item.decrypted)) {
      allMatch = false
    }
  }

  if (!allMatch) {
    const failure = await recordRecoveryFailure(req, cleanEmail)
    if (failure.locked) {
      res.set('Retry-After', String(failure.retryAfterSec))
      res.status(429).json({
        error: 'Too many failed recovery attempts. Please try again in 15 minutes.',
        retryAfterSec: failure.retryAfterSec,
      })
      return { ok: false }
    }
    res.status(400).json({
      error: `One or more answers do not match our records. ${failure.attemptsRemaining} attempt${failure.attemptsRemaining === 1 ? '' : 's'} remaining before temporary lockout.`,
    })
    return { ok: false }
  }

  await clearRecoveryFailures(cleanEmail)
  return { ok: true, user }
}

export async function verifySecurityRecovery(req, res, next) {
  try {
    const { email, answers } = req.validated
    const cleanEmail = email.trim().toLowerCase()

    const result = await verifyAnswersForEmail(req, res, cleanEmail, answers)
    if (!result.ok) return

    const resetToken = signToken({ sub: result.user.id, email: result.user.email, purpose: 'password-reset' }, '15m')
    res.json({ verified: true, resetToken })
  } catch (err) {
    next(err)
  }
}

export async function resetPasswordWithRecovery(req, res, next) {
  try {
    const { email, answers, newPassword } = req.validated
    const cleanEmail = email.trim().toLowerCase()

    const result = await verifyAnswersForEmail(req, res, cleanEmail, answers)
    if (!result.ok) return
    const { user } = result

    const password_hash = await bcrypt.hash(newPassword, 10)
    await updateInternalAdminUserById(user.id, { password_hash })

    const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Admin'
    await logActivity(null, name, 'Password Reset', `Password reset via security questions for ${cleanEmail}`, '#f59e0b')
    await writeAuditLog({ actor: user.email, tableName: 'admin_users', recordId: user.id, action: 'UPDATE', newValues: { passwordReset: true } })

    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}
