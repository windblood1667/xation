(() => {
  const dialog = document.querySelector('#intro')
  const canvas = dialog.querySelector('canvas')
  const ctx = canvas.getContext('2d')
  const replay = document.querySelector('#replay')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const choice = new URLSearchParams(location.search).get('intro')
  const override = ['ink','paper','blue'].includes(choice) ? choice : null
  const logo = document.querySelector('.bar .brand')
  const mark = logo.querySelector('.brand-mark')
  let frame
  const ready = document.fonts.load('120px "Maple Mono Normal"', 'Light Live Life Xation')
    .catch(() => console.warn('Xation: using the system terminal font. Check maple.css.'))
  async function play() {
    await ready
    if (dialog.open) return
    const variant = override ?? (document.documentElement.dataset.theme === 'dark' ? 'ink' : 'paper')
    dialog.dataset.variant = variant
    window.scrollTo({top: 0, behavior: 'instant'})
    dialog.showModal()
    const start = performance.now()
    function tick(now) {
      const ratio = Math.min(devicePixelRatio, 2)
      const width = Math.round(canvas.clientWidth*ratio)
      const height = Math.round(canvas.clientHeight*ratio)
      if (width !== canvas.width || height !== canvas.height) {
        canvas.width = width
        canvas.height = height
      }
      const elapsed = (now-start)/1000
      const bounds = mark.getBoundingClientRect()
      const scale = bounds.width * ratio / 108
      const target = {
        x: (bounds.left + bounds.width / 2) * ratio,
        y: (bounds.top + bounds.height / 2) * ratio,
        scale,
      }
      // Hand off to the actual navigation SVG only after the two symbols coincide.
      const handoff = Math.max(0, Math.min(1, (elapsed - 4.91) / .21))
      drawXation(ctx, elapsed, variant, target)
      logo.style.opacity = handoff
      canvas.style.opacity = 1 - handoff
      dialog.querySelector('button').style.opacity = Math.max(0, Math.min(1, (4.55 - elapsed) / .25))
      if (elapsed >= 5.12) dialog.close()
      else frame = requestAnimationFrame(tick)
    }
    tick(start)
  }
  dialog.addEventListener('close', () => {
    cancelAnimationFrame(frame)
    logo.style.removeProperty('opacity')
  })
  dialog.querySelector('button').onclick = () => dialog.close()
  replay.onclick = play
  if (!reduce.matches && !location.hash && !document.hidden) {
    try {
      const key = 'xation-intro-' + (override ?? 'auto')
      if (sessionStorage.getItem(key)) return
      sessionStorage.setItem(key,'seen')
    } catch {
      // Private browsing may disable storage. Keep manual playback available.
      return
    }
    play()
  }
})()
