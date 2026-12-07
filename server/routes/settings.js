import { Router } from 'express'
import {
  deleteActivityLog,
  deleteAllActivityLogs,
  getSecurityQuestionAnswers,
  getSecurityQuestions,
  getSettings,
  listActivityLogs,
  updateAppSettings,
  updateProfile,
  updateSecurityQuestions,
} from '../controllers/settingsController.js'
import { requireAdmin, requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { profileUpdateSchema, securityQuestionsUpdateSchema } from '../validation/schemas.js'

export const settingsRouter = Router()
settingsRouter.use(requireAuth)
settingsRouter.get('/', getSettings)
settingsRouter.put('/profile', validate(profileUpdateSchema), updateProfile)
settingsRouter.patch('/profile', validate(profileUpdateSchema), updateProfile)
settingsRouter.put('/app', updateAppSettings)
settingsRouter.patch('/app', updateAppSettings)

export const securityQuestionsRouter = Router()
securityQuestionsRouter.use(requireAuth)
securityQuestionsRouter.get('/', getSecurityQuestions)
securityQuestionsRouter.get('/answers', requireAdmin, getSecurityQuestionAnswers)
securityQuestionsRouter.put('/', requireAdmin, validate(securityQuestionsUpdateSchema), updateSecurityQuestions)

export const activityLogsRouter = Router()
activityLogsRouter.use(requireAuth)
activityLogsRouter.get('/', listActivityLogs)
activityLogsRouter.delete('/', deleteAllActivityLogs)
activityLogsRouter.delete('/:id', deleteActivityLog)
