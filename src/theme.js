// Each theme defines every system color variable used by the app.
export const THEMES = [
  { id: 'blush', name: 'Blush Pink', vars: { primary: '#FC809F', 'primary-dark': '#E05580', 'primary-light': '#FFE9EF', 'primary-soft': '#FFBCCD', bg: '#FFF5F7', border: '#FFC9D7', tint: '#FDF0F5', track: '#FBE3EA', text: '#3D1A24', 'text-muted': '#A87080' } },
  { id: 'lavender', name: 'Lavender', vars: { primary: '#9B7BEA', 'primary-dark': '#7656D1', 'primary-light': '#F0EAFF', 'primary-soft': '#CDBDF7', bg: '#F8F5FF', border: '#DCCFFB', tint: '#F3EEFF', track: '#E7DEFB', text: '#2A1F45', 'text-muted': '#8577A8' } },
  { id: 'ocean', name: 'Ocean Blue', vars: { primary: '#3B8FE0', 'primary-dark': '#2470BD', 'primary-light': '#E6F1FD', 'primary-soft': '#B3D4F6', bg: '#F4F8FD', border: '#C9DFF7', tint: '#EDF4FC', track: '#DCEAF9', text: '#17263A', 'text-muted': '#6E86A3' } },
  { id: 'mint', name: 'Mint Green', vars: { primary: '#2FB58A', 'primary-dark': '#1F9070', 'primary-light': '#E3F7F0', 'primary-soft': '#A9E3CF', bg: '#F3FBF8', border: '#C3EBDD', tint: '#EAF7F2', track: '#D6F0E6', text: '#143329', 'text-muted': '#6A9686' } },
  { id: 'peach', name: 'Peach', vars: { primary: '#F28C5B', 'primary-dark': '#D66C3B', 'primary-light': '#FEEDE4', 'primary-soft': '#F9C6AC', bg: '#FFF7F2', border: '#FAD5C2', tint: '#FDF1EA', track: '#FBE2D4', text: '#3B2015', 'text-muted': '#A97C69' } },
  { id: 'slate', name: 'Slate', vars: { primary: '#5B6B82', 'primary-dark': '#424F63', 'primary-light': '#EAEEF3', 'primary-soft': '#BCC5D3', bg: '#F5F7FA', border: '#D5DCE5', tint: '#EEF1F5', track: '#E0E5EC', text: '#1E2633', 'text-muted': '#7A8597' } },
]

const KEY = 'ml-theme'

export const getThemeId = () => {
  try { return localStorage.getItem(KEY) || THEMES[0].id } catch { return THEMES[0].id }
}

export const applyTheme = (id) => {
  const theme = THEMES.find(t => t.id === id) || THEMES[0]
  const root = document.documentElement
  Object.entries(theme.vars).forEach(([k, v]) => root.style.setProperty(`--${k}`, v))
  root.style.setProperty('--sidebar-border', theme.vars.border)
  try { localStorage.setItem(KEY, theme.id) } catch {}
  return theme.id
}

// Surface style: 'solid' (default) or 'glass' (glassmorphism), toggled via a class on <html>
export const SURFACES = [
  { id: 'solid', name: 'Solid', desc: 'Clean, opaque cards on a soft background.' },
  { id: 'glass', name: 'Glassmorphism', desc: 'Frosted, translucent panels over a vivid backdrop.' },
]

const SURFACE_KEY = 'ml-surface'

export const getSurface = () => {
  try { return localStorage.getItem(SURFACE_KEY) === 'glass' ? 'glass' : 'solid' } catch { return 'solid' }
}

export const applySurface = (id) => {
  const surface = id === 'glass' ? 'glass' : 'solid'
  document.documentElement.classList.toggle('glass', surface === 'glass')
  try { localStorage.setItem(SURFACE_KEY, surface) } catch {}
  return surface
}
