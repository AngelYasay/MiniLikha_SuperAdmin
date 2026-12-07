import { Router } from 'express'
import { createOrganization, deleteOrganization, listOrganizations, updateOrganization } from '../controllers/organizationsController.js'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { orgSchema, orgUpdateSchema } from '../validation/schemas.js'

const router = Router()
router.use(requireAuth)

router.get('/', listOrganizations)
router.post('/', validate(orgSchema), createOrganization)
router.put('/:id', validate(orgUpdateSchema), updateOrganization)
router.patch('/:id', validate(orgUpdateSchema), updateOrganization)
router.delete('/:id', deleteOrganization)

export default router
