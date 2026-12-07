import { Router } from 'express'
import {
  createNotificationHandler,
  deleteAllNotifications,
  deleteNotification,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../controllers/notificationsController.js'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { notificationSchema } from '../validation/schemas.js'

const router = Router()
router.use(requireAuth)

router.get('/', listNotifications)
router.post('/', validate(notificationSchema), createNotificationHandler)
router.patch('/read-all', markAllNotificationsRead)
router.patch('/:id/read', markNotificationRead)
router.delete('/', deleteAllNotifications)
router.delete('/:id', deleteNotification)

export default router
