// Shared admin display helpers (account state now lives on the backend)
const DEFAULT_EMAIL = 'admin@minilikha.com'
export const EMPTY_PROFILE = { firstName: '', lastName: '', email: DEFAULT_EMAIL, phone: '', avatarUrl: '', role: 'Super Admin' }

export const displayName = (p = {}) => [p.firstName, p.lastName].filter(Boolean).join(' ') || 'Admin'

export const initials = (p = {}) => (((p.firstName || '')[0] || '') + ((p.lastName || '')[0] || '')).toUpperCase() || 'A'
