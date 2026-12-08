import { Router } from 'express'
import {
  changePassword,
  getPublicSecurityQuestions,
  login,
  logout,
  me,
  resetPasswordWithRecovery,
  verifySecurityRecovery,
} from '../controllers/authController.js'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import { changePasswordSchema, loginSchema, resetRecoverySchema, verifyRecoverySchema } from '../validation/schemas.js'

const router = Router()

router.post('/login', validate(loginSchema), login)
router.post('/logout', logout)
router.get('/me', requireAuth, me)
router.post('/change-password', requireAuth, validate(changePasswordSchema), changePassword)
router.get('/recovery/questions', getPublicSecurityQuestions)
router.post('/recovery/verify', validate(verifyRecoverySchema), verifySecurityRecovery)
router.post('/recovery/reset', validate(resetRecoverySchema), resetPasswordWithRecovery)

export default router
