import { Router } from 'express'
import { createStaff, deleteStaff, listStaff, updateStaff } from '../controllers/staffController.js'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { staffSchema, staffUpdateSchema } from '../validation/schemas.js'

const router = Router()
router.use(requireAuth)

router.get('/', listStaff)
router.post('/', validate(staffSchema), createStaff)
router.put('/:id', validate(staffUpdateSchema), updateStaff)
router.patch('/:id', validate(staffUpdateSchema), updateStaff)
router.delete('/:id', deleteStaff)

export default router
