export function notFoundHandler(req, res) {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` })
}

function mapDatabaseError(err) {
  const code = err?.code
  if (err?.type === 'entity.too.large') return { status: 413, message: 'Request payload is too large. Upload images separately via /api/uploads.' }
  if (err?.type === 'entity.parse.failed') return { status: 400, message: 'Invalid JSON request body.' }
  if (err?.name === 'MulterError') return { status: 400, message: err.message || 'File upload error.' }
  if (code === '22P02') return { status: 400, message: 'Invalid ID format.' }
  if (code === '23503') return { status: 400, message: err.detail || 'Referenced organization or record does not exist.' }
  if (code === '23505') return { status: 409, message: err.detail || 'A record with this unique value already exists.' }
  if (code === '23514') return { status: 400, message: err.message || 'Input violates database constraints.' }
  if (code === '42501') return { status: 403, message: 'Permission denied by organization security policy.' }
  if (code === 'PGRST116') return { status: 404, message: 'Requested record was not found.' }
  return null
}

export function errorHandler(err, req, res, _next) {
  const mapped = mapDatabaseError(err)
  const status = err?.status || err?.statusCode || mapped?.status || 500
  const message = mapped?.message || err?.message || 'Internal server error'

  console.error(`[server error] ${req.method} ${req.originalUrl} -> ${status}:`, err?.code || '', message)
  if (status >= 500 && err?.stack) {
    console.error(err.stack)
  }
  if (!res.headersSent) {
    res.status(status).json({ error: message })
  }
}
