import { uploadToStorage } from '../lib/supabase.js'

export async function uploadMedia(req, res, next) {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No image file provided.' })
    }
    const folder = String(req.body?.folder || 'uploads').replace(/[^a-z0-9-_]/gi, '') || 'uploads'
    const url = await uploadToStorage(req.file.buffer, req.file.mimetype, folder, req.file.originalname)
    res.status(201).json({ url })
  } catch (err) {
    next(err)
  }
}
