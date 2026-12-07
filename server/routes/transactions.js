import { Router } from 'express'
import { createTransaction, deleteTransaction, listTransactions, updateTransactionStatus } from '../controllers/transactionsController.js'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { transactionSchema, transactionStatusSchema } from '../validation/schemas.js'

const router = Router()
router.use(requireAuth)

router.get('/', listTransactions)
router.post('/', validate(transactionSchema), createTransaction)
router.patch('/:id/status', validate(transactionStatusSchema), updateTransactionStatus)
router.delete('/:id', deleteTransaction)

export default router
