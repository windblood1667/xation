const systemTheme = matchMedia('(prefers-color-scheme: dark)')
let preference = 'system'
try {
  const saved = localStorage.getItem('xation-theme')
  if (saved === 'dark' || saved === 'light') preference = saved
} catch {
  console.warn('Theme storage unavailable. Using system settings.')
}

function applyTheme() {
  const dark = preference === 'system' ? systemTheme.matches : preference === 'dark'
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === preference))
  }
}

applyTheme()
systemTheme.addEventListener('change', applyTheme)
document.addEventListener('DOMContentLoaded', () => {
  applyTheme()
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.onclick = () => {
      preference = button.dataset.mode
      applyTheme()
      try {
        localStorage.setItem('xation-theme', preference)
      } catch {
        console.warn('Theme changed for this page only. Storage is unavailable.')
      }
    }
  }
})
