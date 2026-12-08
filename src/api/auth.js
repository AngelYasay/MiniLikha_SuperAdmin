import { apiFetch, clearAuthToken, setAuthToken } from './client.js'

export const authApi = {
  async login(email, password) {
    const data = await apiFetch('/auth/login', {
      method: 'POST',
      body: { email, password },
      skipUnauthorized: true,
    })
    if (data?.token) setAuthToken(data.token)
    return data
  },

  async logout() {
    try {
      await apiFetch('/auth/logout', { method: 'POST', skipUnauthorized: true })
    } finally {
      clearAuthToken()
    }
  },

  me() {
    return apiFetch('/auth/me')
  },

  changePassword(currentPassword, newPassword) {
    return apiFetch('/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    })
  },

  getRecoveryQuestions(email) {
    return apiFetch(`/auth/recovery/questions?email=${encodeURIComponent(email)}`, {
      skipUnauthorized: true,
    })
  },

  verifyRecoveryAnswers(email, answers) {
    return apiFetch('/auth/recovery/verify', {
      method: 'POST',
      body: { email, answers },
      skipUnauthorized: true,
    })
  },

  resetPasswordWithRecovery(email, answers, newPassword) {
    return apiFetch('/auth/recovery/reset', {
      method: 'POST',
      body: { email, answers, newPassword },
      skipUnauthorized: true,
    })
  },
}
