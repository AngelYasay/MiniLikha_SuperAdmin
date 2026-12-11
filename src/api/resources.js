import { apiFetch } from './client.js'

export const orgsApi = {
  list: () => apiFetch('/organizations'),
  create: (body) => apiFetch('/organizations', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/organizations/${id}`, { method: 'PUT', body }),
  remove: (id) => apiFetch(`/organizations/${id}`, { method: 'DELETE' }),
}

export const productsApi = {
  list: () => apiFetch('/products'),
  getDetails: (id) => apiFetch(`/products/${id}/details`),
  create: (body) => apiFetch('/products', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/products/${id}`, { method: 'PUT', body }),
  remove: (id) => apiFetch(`/products/${id}`, { method: 'DELETE' }),
}

export const categoriesApi = {
  list: () => apiFetch('/categories'),
  create: (body) => apiFetch('/categories', { method: 'POST', body }),
}

export const inventoryApi = {
  list: () => apiFetch('/inventory'),
  create: (body) => apiFetch('/inventory', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/inventory/${id}`, { method: 'PUT', body }),
  restock: (id, quantity) => apiFetch(`/inventory/${id}/restock`, { method: 'POST', body: { quantity } }),
  remove: (id) => apiFetch(`/inventory/${id}`, { method: 'DELETE' }),
}

export const materialsApi = {
  list: () => apiFetch('/materials'),
  create: (body) => apiFetch('/materials', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/materials/${id}`, { method: 'PUT', body }),
  restock: (id, quantity) => apiFetch(`/materials/${id}/restock`, { method: 'POST', body: { quantity } }),
  remove: (id) => apiFetch(`/materials/${id}`, { method: 'DELETE' }),
}

export const customersApi = {
  list: () => apiFetch('/customers'),
  create: (body) => apiFetch('/customers', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/customers/${id}`, { method: 'PUT', body }),
  remove: (id) => apiFetch(`/customers/${id}`, { method: 'DELETE' }),
}

export const transactionsApi = {
  list: ({ summary = false } = {}) => apiFetch(summary ? '/transactions?summary=true' : '/transactions'),
  create: (body) => apiFetch('/transactions', { method: 'POST', body }),
  updateStatus: (id, status) => apiFetch(`/transactions/${id}/status`, { method: 'PATCH', body: { status } }),
  remove: (id) => apiFetch(`/transactions/${id}`, { method: 'DELETE' }),
}

export const reportsApi = {
  transactions: ({ from, to, orgId }) => {
    const params = new URLSearchParams()
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    if (orgId) params.set('orgId', orgId)
    return apiFetch(`/reports/transactions?${params.toString()}`)
  },
}

export const staffApi = {
  list: () => apiFetch('/staff'),
  create: (body) => apiFetch('/staff', { method: 'POST', body }),
  update: (id, body) => apiFetch(`/staff/${id}`, { method: 'PUT', body }),
  remove: (id) => apiFetch(`/staff/${id}`, { method: 'DELETE' }),
}

export const suppliersApi = {
  list: () => apiFetch('/suppliers'),
  update: (id, body) => apiFetch(`/suppliers/${id}`, { method: 'PUT', body }),
  remove: (id) => apiFetch(`/suppliers/${id}`, { method: 'DELETE' }),
}

export const notificationsApi = {
  list: () => apiFetch('/notifications?limit=100'),
  create: (body) => apiFetch('/notifications', { method: 'POST', body }),
  markRead: (id) => apiFetch(`/notifications/${id}/read`, { method: 'PATCH' }),
  markAllRead: () => apiFetch('/notifications/read-all', { method: 'PATCH' }),
  remove: (id) => apiFetch(`/notifications/${id}`, { method: 'DELETE' }),
  removeAll: () => apiFetch('/notifications', { method: 'DELETE' }),
}

export const activityLogsApi = {
  list: () => apiFetch('/activity-logs'),
  remove: (id) => apiFetch(`/activity-logs/${id}`, { method: 'DELETE' }),
  removeAll: () => apiFetch('/activity-logs', { method: 'DELETE' }),
}

export const settingsApi = {
  get: () => apiFetch('/settings'),
  updateProfile: (body) => apiFetch('/settings/profile', { method: 'PUT', body }),
  updateApp: (body) => apiFetch('/settings/app', { method: 'PUT', body }),
  getSecurityQuestions: () => apiFetch('/security-questions'),
  getSecurityAnswers: () => apiFetch('/security-questions/answers'),
  updateSecurityQuestions: (questions) => apiFetch('/security-questions', { method: 'PUT', body: { questions } }),
}

export const uploadsApi = {
  uploadImage: (file, folder = 'uploads') => {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('folder', folder)
    return apiFetch('/uploads', { method: 'POST', body: formData })
  },
}

export const syncApi = {
  syncNow: (dbKey = null) => apiFetch('/sync', { method: 'POST', body: dbKey ? { dbKey } : {} }),
  logs: () => apiFetch('/sync/logs'),
}
