(() => {
  const canvas = document.querySelector('#eip-canvas')
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
  const S = 64
  const HALF_GRID = 5 // 10x10 field: indices -5..4 (center 2x2 is -1..0)
  const LOOP_MS = 10400

  function clamp(v, min = 0, max = 1) {
    return v < min ? min : v > max ? max : v
  }

  function lerp(a, b, t) {
    return a + (b - a) * t
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3)
  }

  // Deterministic interlocking edge orientation so every shared edge matches identically.
  // Returns +1 or -1.
  function hEdgeSign(gx, gy) {
    return ((gx + gy) & 1) === 0 ? 1 : -1
  }

  function vEdgeSign(gx, gy) {
    return ((gx + gy) & 1) === 0 ? -1 : 1
  }

  // Trace one edge of a classic jigsaw piece from (x0,y0) to (x1,y1).
  // `dir` = +1 means tab protrudes outward (to the left of travel vector when going clockwise).
  function traceJigsawEdge(c, x0, y0, x1, y1, dir) {
    const dx = x1 - x0
    const dy = y1 - y0
    const len = Math.hypot(dx, dy)
    const ux = dx / len
    const uy = dy / len
    // Outward normal for clockwise traversal of a screen-space rectangle
    const nx = uy * dir
    const ny = -ux * dir
    const px = (t, n) => [x0 + ux * (t * len) + nx * (n * len), y0 + uy * (t * len) + ny * (n * len)]

    const a = px(0.35, 0)
    c.lineTo(a[0], a[1])

    const c1 = px(0.38, 0.0)
    const c2 = px(0.34, 0.14)
    const p1 = px(0.41, 0.21)
    c.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], p1[0], p1[1])

    const c3 = px(0.46, 0.26)
    const c4 = px(0.54, 0.26)
    const p2 = px(0.59, 0.21)
    c.bezierCurveTo(c3[0], c3[1], c4[0], c4[1], p2[0], p2[1])

    const c5 = px(0.66, 0.14)
    const c6 = px(0.62, 0.0)
    const b = px(0.65, 0)
    c.bezierCurveTo(c5[0], c5[1], c6[0], c6[1], b[0], b[1])

    c.lineTo(x1, y1)
  }

  function tracePiece(c, gx, gy, size) {
    const x = gx * size
    const y = gy * size
    // Outward normal sign for each edge of piece (gx, gy)
    const top = hEdgeSign(gx, gy)
    const right = -vEdgeSign(gx + 1, gy)
    const bottom = -hEdgeSign(gx, gy + 1)
    const left = vEdgeSign(gx, gy)

    c.beginPath()
    c.moveTo(x, y)
    traceJigsawEdge(c, x, y, x + size, y, top)
    traceJigsawEdge(c, x + size, y, x + size, y + size, right)
    traceJigsawEdge(c, x + size, y + size, x, y + size, bottom)
    traceJigsawEdge(c, x, y + size, x, y, left)
    c.closePath()
  }

  function readTheme() {
    const style = getComputedStyle(document.documentElement)
    const isDark = document.documentElement.dataset.theme === 'dark'
    return {
      isDark,
      paper: style.getPropertyValue('--paper').trim() || (isDark ? '#191924' : '#ffffff'),
      tint: style.getPropertyValue('--tint').trim() || (isDark ? '#292943' : '#eeeeff'),
      line: style.getPropertyValue('--line').trim() || (isDark ? '#313144' : '#ddddef'),
      accent: style.getPropertyValue('--accent').trim() || (isDark ? '#a5a8ff' : '#5054d8'),
      rose: style.getPropertyValue('--rose').trim() || (isDark ? '#e89ca0' : '#cf5f67'),
    }
  }

  function parseHex(color) {
    const c = color.trim()
    const rgbMatch = c.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i)
    if (rgbMatch) return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])]
    const h = c.replace('#', '')
    const full = h.length === 3 ? h.split('').map(ch => ch + ch).join('') : h.slice(0, 6)
    const num = parseInt(full, 16)
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255]
  }

  function rgba(hex, alpha) {
    const [r, g, b] = parseHex(hex)
    return `rgba(${r},${g},${b},${alpha})`
  }

  function mixHex(a, b, t) {
    const ca = parseHex(a)
    const cb = parseHex(b)
    const r = Math.round(lerp(ca[0], cb[0], t))
    const g = Math.round(lerp(ca[1], cb[1], t))
    const bl = Math.round(lerp(ca[2], cb[2], t))
    return `rgb(${r},${g},${bl})`
  }

  function isCenter2x2(gx, gy) {
    return (gx === -1 || gx === 0) && (gy === -1 || gy === 0)
  }

  // Chebyshev ring distance from the center 2x2 (center = 0, immediate surround = 1, etc.)
  function ringDistance(gx, gy) {
    const dx = gx < -1 ? -1 - gx : gx > 0 ? gx : 0
    const dy = gy < -1 ? -1 - gy : gy > 0 ? gy : 0
    return Math.max(dx, dy)
  }

  function drawPiece(gx, gy, opts) {
    const {
      fill,
      stroke,
      lineWidth = 1.4,
      alpha = 1,
      offsetX = 0,
      offsetY = 0,
      scale = 1,
      shadow = 0,
      glow = 0,
      glowColor = '#5054d8',
    } = opts
    if (alpha <= 0.005) return

    ctx.save()
    ctx.globalAlpha = alpha
    const cx = (gx + 0.5) * S
    const cy = (gy + 0.5) * S
    ctx.translate(cx + offsetX, cy + offsetY)
    ctx.scale(scale, scale)
    ctx.translate(-cx, -cy)

    tracePiece(ctx, gx, gy, S)

    if (shadow > 0) {
      ctx.shadowColor = `rgba(18,18,38,${shadow})`
      ctx.shadowBlur = 18 * shadow + 6
      ctx.shadowOffsetY = 6 * shadow + 2
    } else if (glow > 0) {
      ctx.shadowColor = rgba(glowColor, glow * 0.5)
      ctx.shadowBlur = 16 * glow
      ctx.shadowOffsetY = 0
    }

    ctx.fillStyle = fill
    ctx.fill()

    ctx.shadowColor = 'transparent'
    ctx.shadowBlur = 0
    ctx.shadowOffsetY = 0

    ctx.lineWidth = lineWidth
    ctx.lineJoin = 'round'
    ctx.strokeStyle = stroke
    ctx.stroke()
    ctx.restore()
  }

  let width = 0
  let height = 0
  let dpr = 1

  function resize() {
    const rect = canvas.getBoundingClientRect()
    dpr = Math.min(window.devicePixelRatio || 1, 2)
    width = Math.max(1, Math.round(rect.width))
    height = Math.max(1, Math.round(rect.height))
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
  }

  function renderAt(tMs) {
    if (width <= 1 || height <= 1) resize()
    const t = ((tMs % LOOP_MS) + LOOP_MS) % LOOP_MS
    const theme = readTheme()

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)

    // Base camera scale so the 2x2 (plus outward tabs) sits comfortably inside the card
    const baseZoom = Math.min(width, height) / (2.75 * S)
    const farZoom = Math.min(width, height) / (8.4 * S)

    // Phases
    const liftT = easeOutCubic(clamp((t - 850) / 450))
    const swapT = easeInOutCubic(clamp((t - 1350) / 1650))
    const dropT = easeOutCubic(clamp((t - 3000) / 500))
    const zoomOutT = easeInOutCubic(clamp((t - 3550) / 1550))
    const rippleElapsed = t - 5100 // 5100..8250
    const zoomInT = easeInOutCubic(clamp((t - 8250) / 1550))

    // Camera zoom factor
    let camScale = baseZoom
    if (t >= 3550 && t < 8250) {
      camScale = lerp(baseZoom, farZoom, zoomOutT)
    } else if (t >= 8250 && t < 9800) {
      camScale = lerp(farZoom, baseZoom, zoomInT)
    }

    // Outer rings visibility
    let outerAlpha = 0
    if (t >= 3550 && t < 8250) {
      outerAlpha = easeOutCubic(clamp((t - 3650) / 1100))
    } else if (t >= 8250 && t < 9800) {
      outerAlpha = 1 - easeInOutCubic(clamp((t - 8250) / 1150))
    }

    // How much the rose tint on the newly swapped piece settles back into the base palette during the ripple
    const harmonizeT = t >= 5100 && t < 8250 ? easeInOutCubic(clamp((t - 5300) / 900)) : t >= 8250 ? 1 : 0

    // Center active slot (top-right of the 2x2)
    const slotX = 0
    const slotY = -1

    // Radial vignette mask fade so outer edges blend softly into the card paper
    ctx.save()
    ctx.translate(width / 2, height / 2)
    ctx.scale(camScale, camScale)

    // 1. Draw outer rings first (behind center 2x2)
    if (outerAlpha > 0.01) {
      for (let gy = -HALF_GRID; gy < HALF_GRID; gy++) {
        for (let gx = -HALF_GRID; gx < HALF_GRID; gx++) {
          if (isCenter2x2(gx, gy)) continue
          const ring = ringDistance(gx, gy)
          const ringPulseCenter = ring * 440 + 220
          const wave = rippleElapsed > 0 ? Math.exp(-Math.pow((rippleElapsed - ringPulseCenter) / 290, 2)) : 0
          const distFade = clamp(1 - (ring - 1) * 0.14, 0.25, 1)
          const fill = wave > 0.01
            ? mixHex(theme.tint, theme.accent, wave * (theme.isDark ? 0.55 : 0.42))
            : theme.paper
          const stroke = wave > 0.01
            ? mixHex(theme.line, theme.accent, wave * 0.85)
            : theme.line

          drawPiece(gx, gy, {
            fill,
            stroke,
            lineWidth: 1.25 / Math.max(camScale / baseZoom, 0.55),
            alpha: outerAlpha * distFade * (0.72 + wave * 0.28),
            glow: wave * 0.65,
            glowColor: theme.accent,
          })
        }
      }
    }

    // 2. Draw the 3 stationary pieces of the center 2x2
    const centerWave = rippleElapsed > 0 ? Math.exp(-Math.pow((rippleElapsed - 160) / 310, 2)) : 0
    for (let gy = -1; gy <= 0; gy++) {
      for (let gx = -1; gx <= 0; gx++) {
        if (gx === slotX && gy === slotY) continue
        const fill = centerWave > 0.01
          ? mixHex(theme.tint, theme.accent, centerWave * (theme.isDark ? 0.58 : 0.45))
          : theme.tint
        const stroke = centerWave > 0.01
          ? mixHex(theme.accent, theme.paper, centerWave * 0.1)
          : rgba(theme.accent, theme.isDark ? 0.48 : 0.36)

        drawPiece(gx, gy, {
          fill,
          stroke,
          lineWidth: 1.45,
          glow: centerWave * 0.85,
          glowColor: theme.accent,
        })
      }
    }

    // 3. Draw the active slot (paired horizontal swap: old leaves LEFT, new enters from RIGHT at exact same velocity)
    const travel = 2.9 * S
    const isSwappingWindow = t >= 850 && t < 3550
    const oldPresent = t < 3000
    const newPresent = t >= 1350

    // Subtle socket outline visible during swap gap
    if (isSwappingWindow && swapT > 0.02 && swapT < 0.98) {
      ctx.save()
      tracePiece(ctx, slotX, slotY, S)
      ctx.setLineDash([4, 4])
      ctx.lineWidth = 1.25
      ctx.strokeStyle = rgba(theme.accent, 0.35)
      ctx.stroke()
      ctx.restore()
    }

    // Outgoing piece (glides LEFT)
    if (oldPresent) {
      const liftScale = lerp(1, 1.045, liftT)
      const dx = -swapT * travel
      const fadeOut = 1 - easeInOutCubic(clamp((swapT - 0.55) / 0.45))
      drawPiece(slotX, slotY, {
        fill: theme.tint,
        stroke: rgba(theme.accent, theme.isDark ? 0.5 : 0.4),
        lineWidth: 1.45,
        offsetX: dx,
        scale: liftScale,
        shadow: liftT * 0.32,
        alpha: fadeOut,
      })
    }

    // Incoming piece (glides from RIGHT -> LEFT at exact same paired speed, tinted soft rose until ripple harmonizes it)
    if (newPresent) {
      const dx = (1 - swapT) * travel
      const elevated = 1 - dropT
      const pieceScale = lerp(1, 1.045, elevated)
      const fadeIn = easeOutCubic(clamp(swapT / 0.32))
      const roseFill = mixHex(theme.paper, theme.rose, theme.isDark ? 0.24 : 0.16)
      const baseFill = centerWave > 0.01
        ? mixHex(theme.tint, theme.accent, centerWave * (theme.isDark ? 0.58 : 0.45))
        : theme.tint
      const fill = mixHex(roseFill, baseFill, harmonizeT)
      const stroke = mixHex(theme.rose, rgba(theme.accent, theme.isDark ? 0.5 : 0.4).startsWith('rgb') ? theme.accent : theme.accent, harmonizeT)

      drawPiece(slotX, slotY, {
        fill,
        stroke,
        lineWidth: 1.6,
        offsetX: dx,
        scale: pieceScale,
        shadow: elevated * 0.36,
        glow: centerWave * 0.85,
        glowColor: theme.accent,
        alpha: fadeIn,
      })
    }

    ctx.restore()
  }

  resize()
  if (reduce.matches) {
    renderAt(0)
  } else {
    let start = performance.now()
    const loop = now => {
      renderAt(now - start)
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  }

  const ro = new ResizeObserver(() => {
    resize()
    if (reduce.matches) renderAt(0)
  })
  ro.observe(canvas)
})()
