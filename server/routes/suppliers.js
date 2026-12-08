import { Router } from 'express'
import { deleteSupplier, listSuppliers, updateSupplier } from '../controllers/suppliersController.js'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { supplierUpdateSchema } from '../validation/schemas.js'

const router = Router()
router.use(requireAuth)

router.get('/', listSuppliers)
router.put('/:id', validate(supplierUpdateSchema), updateSupplier)
router.patch('/:id', validate(supplierUpdateSchema), updateSupplier)
router.delete('/:id', deleteSupplier)

export default router
