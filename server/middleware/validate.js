export function validate(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body)
    if (!result.success) {
      const issues = result.error.issues.map(i => `${i.path.join('.') || 'body'}: ${i.message}`)
      return res.status(400).json({ error: issues[0] || 'Validation failed.', details: issues })
    }
    req.validated = result.data
    next()
  }
}
