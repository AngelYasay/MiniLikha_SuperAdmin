import { Router } from 'express'
import { inventoryController, materialsController } from '../controllers/inventoryController.js'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { inventorySchema, inventoryUpdateSchema, restockSchema } from '../validation/schemas.js'

function buildRouter(ctrl) {
  const router = Router()
  router.use(requireAuth)
  router.get('/', ctrl.list)
  router.post('/', validate(inventorySchema), ctrl.create)
  router.put('/:id', validate(inventoryUpdateSchema), ctrl.update)
  router.patch('/:id', validate(inventoryUpdateSchema), ctrl.update)
  router.post('/:id/restock', validate(restockSchema), ctrl.restock)
  router.delete('/:id', ctrl.remove)
  return router
}

export const inventoryRouter = buildRouter(inventoryController)
export const materialsRouter = buildRouter(materialsController)
