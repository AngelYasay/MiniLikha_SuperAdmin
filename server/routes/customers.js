import { Router } from 'express'
import { createCustomer, deleteCustomer, listCustomers, updateCustomer } from '../controllers/customersController.js'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { customerSchema, customerUpdateSchema } from '../validation/schemas.js'

const router = Router()
router.use(requireAuth)

router.get('/', listCustomers)
router.post('/', validate(customerSchema), createCustomer)
router.put('/:id', validate(customerUpdateSchema), updateCustomer)
router.patch('/:id', validate(customerUpdateSchema), updateCustomer)
router.delete('/:id', deleteCustomer)

export default router
