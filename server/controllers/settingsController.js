import { deleteStorageFileByUrl, ensureSupabase, uploadDataUrlIfNeeded } from '../lib/supabase.js'
import {
  deleteAllInternalActivityLogs,
  deleteInternalActivityLogById,
  getFirstInternalAdminUser,
  getInternalActivityLogById,
  getInternalAdminUserById,
  getInternalAppSettingByKey,
  listInternalActivityLogs,
  listInternalAppSettings,
  updateInternalAdminUserById,
  upsertInternalAppSetting,
} from '../lib/internalDb.js'
import { broadcastChange } from '../lib/realtime.js'
import { getConfiguredSessionTimeoutSec, invalidateSessionTimeoutCache, refreshSessionTimeout, signToken } from '../middleware/auth.js'
import { decryptSecurityAnswer, encryptSecurityAnswer } from '../lib/securityCrypto.js'
import { mapActivity, mapAdmin } from '../utils/mappers.js'
import { assertValidUuid, logActivity, parseSessionTimeoutSeconds, writeAuditLog } from '../utils/helpers.js'

const ALLOWED_BUSINESS_KEYS = ['company', 'tin', 'bizEmail', 'bizPhone', 'bizAddress', 'invoicePrefix', 'taxRate']
const ALLOWED_PREF_KEYS = ['landing', 'session', 'timezone', 'emailNotif', 'lowStock']

function pickKeys(obj, keys) {
  const out = {}
  for (const k of keys) {
    if (obj && obj[k] !== undefined) out[k] = obj[k]
  }
  return out
}

function assembleSettingsPayload(rows = []) {
  const globalRow = rows.find(r => r.setting_key === 'global') || null
  const businessByOrg = {}
  for (const row of rows) {
    if (String(row.setting_key || '').startsWith('org:')) {
      const orgName = String(row.setting_key).slice(4)
      businessByOrg[orgName] = pickKeys(row.business, ALLOWED_BUSINESS_KEYS)
    }
  }
  return {
    themeId: globalRow?.theme_id || 'blush',
    surface: globalRow?.surface || 'solid',
    ...pickKeys(globalRow?.business, ALLOWED_BUSINESS_KEYS),
    ...pickKeys(globalRow?.preferences, ALLOWED_PREF_KEYS),
    businessByOrg,
  }
}

export async function getSettings(req, res, next) {
  try {
    const [user, settingRows, logs] = await Promise.all([
      getInternalAdminUserById(req.user.sub),
      listInternalAppSettings(),
      listInternalActivityLogs(200),
    ])

    res.json({
      profile: mapAdmin(user),
      settings: assembleSettingsPayload(settingRows || []),
      activityLogs: (logs || []).map(mapActivity),
    })
  } catch (err) {
    next(err)
  }
}

export async function updateProfile(req, res, next) {
  try {
    const sb = ensureSupabase()
    const body = req.validated

    const existing = await getInternalAdminUserById(req.user.sub)
    if (!existing) return res.status(404).json({ error: 'Admin user not found.' })

    const updates = {}
    if (body.firstName !== undefined) updates.first_name = body.firstName.trim()
    if (body.lastName !== undefined) updates.last_name = body.lastName.trim()
    if (body.email !== undefined) updates.email = body.email.trim().toLowerCase()
    if (body.phone !== undefined) updates.phone = body.phone.trim()
    if (body.avatarUrl !== undefined) {
      const nextUrl = body.avatarUrl ? await uploadDataUrlIfNeeded(body.avatarUrl, 'admin-avatars') : ''
      if (existing.avatar_url && existing.avatar_url !== nextUrl) {
        await deleteStorageFileByUrl(existing.avatar_url)
      }
      updates.avatar_url = nextUrl
    }

    const user = await updateInternalAdminUserById(req.user.sub, updates)

    const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Admin'
    const nameParts = name.trim().split(/\s+/).filter(Boolean)
    const initials = nameParts.length >= 2 ? (nameParts[0][0] + nameParts[nameParts.length - 1][0]).toUpperCase() : name.slice(0, 2).toUpperCase()

    const { data: matchingStaff } = await sb
      .from('staff')
      .select('id')
      .or(`email.ilike.${existing.email},email.ilike.${user.email}`)
      .limit(1)

    if (matchingStaff && matchingStaff.length > 0) {
      await sb
        .from('staff')
        .update({
          name,
          email: user.email,
          phone: user.phone || '',
          photo: user.avatar_url || '',
          avatar: initials,
        })
        .eq('id', matchingStaff[0].id)
      broadcastChange('staff', 'UPDATE')
    }

    await logActivity(null, name, 'Update Profile', `Updated admin profile (${user.email})`, '#3b82f6')
    await writeAuditLog({
      actor: user.email,
      tableName: 'admin_users',
      recordId: user.id,
      action: 'UPDATE',
      oldValues: { ...existing, password_hash: '[redacted]' },
      newValues: { ...user, password_hash: '[redacted]' },
    })
    broadcastChange('admin_users', 'UPDATE')

    res.json({ profile: mapAdmin(user) })
  } catch (err) {
    next(err)
  }
}

export async function updateAppSettings(req, res, next) {
  try {
    const sb = ensureSupabase()
    const body = req.body || {}
    const scope = String(body.scope || '').trim()
    const isPerOrg = Boolean(scope && scope !== 'All Organizations')

    let current = null
    let savedRow = null

    if (isPerOrg) {
      const orgKey = `org:${scope}`
      const existingOrg = await getInternalAppSettingByKey(orgKey)
      current = existingOrg
      const orgBusiness = {
        ...pickKeys(existingOrg?.business, ALLOWED_BUSINESS_KEYS),
        ...pickKeys(body.business, ALLOWED_BUSINESS_KEYS),
      }
      if (body.taxRate !== undefined) orgBusiness.taxRate = String(body.taxRate)

      savedRow = await upsertInternalAppSetting({
        setting_key: orgKey,
        theme_id: 'blush',
        surface: 'solid',
        business: orgBusiness,
        preferences: {},
      })

      const orgUpdates = {}
      if (body.taxRate !== undefined) orgUpdates.tax = String(body.taxRate)
      if (body.threshold !== undefined) orgUpdates.threshold = String(body.threshold)
      if (body.business?.bizEmail !== undefined) orgUpdates.email = body.business.bizEmail
      if (body.business?.bizPhone !== undefined) orgUpdates.phone = body.business.bizPhone
      if (body.business?.bizAddress !== undefined) orgUpdates.address = body.business.bizAddress
      if (Object.keys(orgUpdates).length > 0) {
        await sb.from('organizations').update(orgUpdates).eq('name', scope)
        broadcastChange('organizations', 'UPDATE')
      }
    } else {
      const existingGlobal = await getInternalAppSettingByKey('global')
      current = existingGlobal

      const business = {
        ...pickKeys(existingGlobal?.business, ALLOWED_BUSINESS_KEYS),
        ...pickKeys(body.business, ALLOWED_BUSINESS_KEYS),
      }
      const preferences = {
        ...pickKeys(existingGlobal?.preferences, ALLOWED_PREF_KEYS),
        ...pickKeys(body.preferences, ALLOWED_PREF_KEYS),
      }

      const payload = {
        setting_key: 'global',
        theme_id: body.themeId || existingGlobal?.theme_id || 'blush',
        surface: body.surface || existingGlobal?.surface || 'solid',
        business,
        preferences,
      }

      savedRow = await upsertInternalAppSetting(payload)

      if (scope === 'All Organizations' && (body.taxRate !== undefined || body.threshold !== undefined)) {
        const orgUpdates = {}
        if (body.taxRate !== undefined) orgUpdates.tax = String(body.taxRate)
        if (body.threshold !== undefined) orgUpdates.threshold = String(body.threshold)
        await sb.from('organizations').update(orgUpdates).neq('name', '')
        broadcastChange('organizations', 'UPDATE')
      }
    }

    let refreshedToken = null
    if (!isPerOrg && body.preferences?.session !== undefined) {
      invalidateSessionTimeoutCache()
      const ttlSec = parseSessionTimeoutSeconds(body.preferences.session)
      if (req.user?.sid) {
        refreshSessionTimeout(req.user.sid, ttlSec)
        refreshedToken = signToken(
          { sub: req.user.sub, email: req.user.email, name: req.user.name, role: req.user.role, sid: req.user.sid },
          ttlSec
        )
      }
    }

    const allRows = await listInternalAppSettings()

    await logActivity(null, req.user?.email, 'Update Settings', scope ? `Saved business rules for ${scope}` : 'Saved system preferences', '#6b7280')
    await writeAuditLog({
      actor: req.user?.email,
      tableName: 'app_settings',
      recordId: savedRow.id,
      action: current ? 'UPDATE' : 'INSERT',
      oldValues: current,
      newValues: savedRow,
    })
    broadcastChange('app_settings', 'UPDATE')

    const payload = { settings: assembleSettingsPayload(allRows || []) }
    if (refreshedToken) {
      payload.token = refreshedToken
      payload.sessionTimeoutSec = await getConfiguredSessionTimeoutSec()
    }
    res.json(payload)
  } catch (err) {
    next(err)
  }
}

function sortSecurityQuestions(raw) {
  return (Array.isArray(raw) ? raw : [])
    .slice()
    .sort((a, b) => Number(a?.sort_order || 0) - Number(b?.sort_order || 0))
}

async function loadAdminSecurityQuestions(userId) {
  if (userId) {
    const data = await getInternalAdminUserById(userId)
    if (data) return data
  }
  return getFirstInternalAdminUser()
}

export async function getSecurityQuestions(req, res, next) {
  try {
    const admin = await loadAdminSecurityQuestions(req.user?.sub)
    const sorted = sortSecurityQuestions(admin?.security_questions)
    res.json({ questions: sorted.map(q => ({ id: q.id, question: q.question })) })
  } catch (err) {
    next(err)
  }
}

export async function getSecurityQuestionAnswers(req, res, next) {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private')
    res.set('Pragma', 'no-cache')

    const admin = await loadAdminSecurityQuestions(req.user?.sub)
    const sorted = sortSecurityQuestions(admin?.security_questions)

    const questions = sorted.map((q) => {
      const decrypted = decryptSecurityAnswer(q.answer_encrypted)
      const needsSetup = !decrypted
      return {
        id: q.id,
        question: q.question,
        answer: decrypted || '',
        needsSetup,
      }
    })

    res.json({
      questions,
      requiresSetup: questions.some(q => q.needsSetup),
    })
  } catch (err) {
    next(err)
  }
}

export async function updateSecurityQuestions(req, res, next) {
  try {
    const { questions } = req.validated
    const admin = await loadAdminSecurityQuestions(req.user?.sub)
    if (!admin) return res.status(404).json({ error: 'Admin user not found.' })

    const existingList = sortSecurityQuestions(admin.security_questions)
    const existingById = new Map(existingList.map(item => [item.id, item]))
    const nextQuestions = questions.map((q, idx) => ({
      id: q.id,
      question: q.question.trim(),
      answer_encrypted: encryptSecurityAnswer(q.answer.trim()),
      sort_order: existingById.get(q.id)?.sort_order ?? idx + 1,
    }))

    await updateInternalAdminUserById(admin.id, { security_questions: nextQuestions })

    await writeAuditLog({
      actor: req.user?.email,
      tableName: 'admin_users',
      recordId: admin.id,
      action: 'UPDATE',
      oldValues: { questions: existingList.map(q => ({ id: q.id, question: q.question })) },
      newValues: { questions: nextQuestions.map(q => ({ id: q.id, question: q.question })), answerUpdated: true },
    })

    await logActivity(null, req.user?.email, 'Security Questions', 'Updated security questions & answers', '#f59e0b')
    broadcastChange('admin_users', 'UPDATE')
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}

export async function listActivityLogs(_req, res, next) {
  try {
    const data = await listInternalActivityLogs()
    res.json({ activityLogs: data.map(mapActivity) })
  } catch (err) {
    next(err)
  }
}

export async function deleteActivityLog(req, res, next) {
  try {
    const { id } = req.params
    assertValidUuid(id, 'activity log')
    const existing = await getInternalActivityLogById(id)
    if (!existing) return res.status(404).json({ error: 'Activity log not found.' })
    await deleteInternalActivityLogById(id)
    await writeAuditLog({ actor: req.user?.email, tableName: 'activity_logs', recordId: id, action: 'DELETE', oldValues: existing })
    broadcastChange('activity_logs', 'DELETE', { recordId: id })
    res.json({ ok: true, id })
  } catch (err) {
    next(err)
  }
}

export async function deleteAllActivityLogs(req, res, next) {
  try {
    await deleteAllInternalActivityLogs()
    await writeAuditLog({ actor: req.user?.email, tableName: 'activity_logs', recordId: 'all', action: 'DELETE', newValues: { deletedAll: true } })
    broadcastChange('activity_logs', 'DELETE', { recordId: 'all' })
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
}
