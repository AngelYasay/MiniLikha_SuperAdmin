import { Router } from 'express'
import multer from 'multer'
import { uploadMedia } from '../controllers/uploadController.js'
import { requireAuth } from '../middleware/auth.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) cb(null, true)
    else cb(new Error('Only image files are allowed.'))
  },
})

const router = Router()
router.use(requireAuth)
router.post('/', (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: 'Image must be 5 MB or smaller.' })
      }
      return res.status(400).json({ error: err.message || 'Invalid image upload.' })
    }
    next()
  })
}, uploadMedia)

export default router
