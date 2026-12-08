import { Router } from 'express'
import { getRecentSyncLogs, syncAllOrganizations } from '../lib/orgSync.js'
import { requireAuth } from '../middleware/auth.js'

const router = Router()
router.use(requireAuth)

router.post('/', async (req, res, next) => {
  try {
    const dbKey = req.body?.dbKey || req.query?.dbKey || null
    const results = await syncAllOrganizations({
      triggerType: 'manual',
      targetDbKey: dbKey ? String(dbKey) : null,
    })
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
