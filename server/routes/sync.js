import { Router } from 'express'
import { getRecentSyncLogs, syncAllOrganizations } from '../lib/orgSync.js'
import { syncAllPeople } from '../lib/personSync.js'
import { isSuperAdmin, requireAdmin, requireAuth } from '../middleware/auth.js'

const router = Router()
router.use(requireAuth)

router.post('/', async (req, res, next) => {
  try {
    const dbKey = req.body?.dbKey || req.query?.dbKey || null
    const [results, peopleResults] = await Promise.all([
      syncAllOrganizations({
        triggerType: 'manual',
        targetDbKey: dbKey ? String(dbKey) : null,
      }),
      isSuperAdmin(req.user)
        ? syncAllPeople({
          triggerType: 'manual',
          targetDbKey: dbKey ? String(dbKey) : null,
        })
        : Promise.resolve([]),
    ])
    if (peopleResults.some(result => result.error)) {
      return res.status(502).json({ ok: false, results, peopleResults, error: 'One or more organization people syncs failed.' })
    }
    res.json({ ok: true, results, peopleResults })
  } catch (err) {
    next(err)
  }
})

router.post('/people', requireAdmin, async (req, res, next) => {
  try {
    const dbKey = req.body?.dbKey || req.query?.dbKey || null
    const results = await syncAllPeople({
      triggerType: 'manual',
      targetDbKey: dbKey ? String(dbKey) : null,
    })
    const failures = results.filter(result => result.error)
    if (failures.length) {
      return res.status(502).json({ ok: false, results, error: 'One or more organization people syncs failed.' })
    }
    res.json({ ok: true, results })
  } catch (err) {
    next(err)
  }
})

router.get('/logs', async (_req, res, next) => {
  try {
    res.json({ logs: getRecentSyncLogs() })
  } catch (err) {
    next(err)
  }
})

export default router
