(() => {
  const dialog = document.querySelector('#intro')
  const canvas = dialog.querySelector('canvas')
  const ctx = canvas.getContext('2d')
  const replay = document.querySelector('#replay')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let frame
  function play() {
    if (dialog.open) return
    dialog.classList.remove('leaving')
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
      drawXation(ctx,elapsed)
      dialog.classList.toggle('leaving', elapsed > 6.55)
      if (elapsed >= 7.05) dialog.close()
      else frame = requestAnimationFrame(tick)
    }
    tick(start)
  }
  dialog.addEventListener('close', () => cancelAnimationFrame(frame))
  dialog.querySelector('button').onclick = () => dialog.close()
  replay.onclick = play
  if (!reduce.matches && !location.hash && !document.hidden) {
    try {
      if (sessionStorage.getItem('xation-intro')) return
      sessionStorage.setItem('xation-intro','seen')
    } catch {
      // Private browsing may disable storage. Keep manual playback available.
      return
    }
    play()
  }
})()
