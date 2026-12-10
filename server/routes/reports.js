import { Router } from 'express'
import { getReportTransactions, getReportsSummary } from '../controllers/reportsController.js'
import { requireAuth } from '../middleware/auth.js'

const router = Router()
router.use(requireAuth)

router.get('/summary', getReportsSummary)
router.get('/transactions', getReportTransactions)

export default router
