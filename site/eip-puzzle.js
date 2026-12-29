(() => {
  const canvas = document.querySelector('#eip-canvas')
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
  const S = 64
  const HALF_GRID = 5 // 10x10 field: indices -5..4 (center 2x2 is -1..0)
  const LOOP_MS = 9200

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

  // Smooth raised-cosine pulse in [0, 1] over [-halfWidth, +halfWidth] (zero abrupt edge)
  function smoothPulse(dist, center, halfWidth) {
    const d = Math.abs(dist - center)
    if (d >= halfWidth) return 0
    return 0.5 * (1 + Math.cos((Math.PI * d) / halfWidth))
  }

  // Deterministic interlocking edge orientation so adjacent pieces share identical seams.
  function hEdgeSign(gx, gy) {
    return ((gx + gy) & 1) === 0 ? 1 : -1
  }

  function vEdgeSign(gx, gy) {
    return ((gx + gy) & 1) === 0 ? -1 : 1
  }

  // Classic axisymmetric mushroom-shaped jigsaw tab/notch (mirrored strictly around t = 0.5).
  // `dir` = +1 protrudes outward; -1 recesses inward.
  function traceJigsawEdge(c, x0, y0, x1, y1, dir) {
    const dx = x1 - x0
    const dy = y1 - y0
    const len = Math.hypot(dx, dy)
    const ux = dx / len
    const uy = dy / len
    const nx = uy * dir
    const ny = -ux * dir
    const px = (t, n) => [x0 + ux * (t * len) + nx * (n * len), y0 + uy * (t * len) + ny * (n * len)]

    const a = px(0.36, 0)
    c.lineTo(a[0], a[1])

    // Left half: pinched neck curving into a rounded mushroom cap crest at (0.50, 0.25)
    const c1 = px(0.425, 0.005)
    const c2 = px(0.415, 0.065)
    const p1 = px(0.375, 0.115)
    c.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], p1[0], p1[1])

    const c3 = px(0.325, 0.175)
    const c4 = px(0.385, 0.25)
    const top = px(0.5, 0.25)
    c.bezierCurveTo(c3[0], c3[1], c4[0], c4[1], top[0], top[1])

    // Right half: exact mirror image (t -> 1 - t) around centerline t = 0.5
    const c5 = px(0.615, 0.25)
    const c6 = px(0.675, 0.175)
    const p2 = px(0.625, 0.115)
    c.bezierCurveTo(c5[0], c5[1], c6[0], c6[1], p2[0], p2[1])

    const c7 = px(0.585, 0.065)
    const c8 = px(0.575, 0.005)
    const b = px(0.64, 0)
    c.bezierCurveTo(c7[0], c7[1], c8[0], c8[1], b[0], b[1])

    c.lineTo(x1, y1)
  }

  function tracePiece(c, gx, gy, size) {
    const x = gx * size
    const y = gy * size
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

  function parseColor(color) {
    const c = color.trim()
    const m = c.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i)
    if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
    const h = c.replace('#', '')
    const full = h.length === 3 ? h.split('').map(ch => ch + ch).join('') : h.slice(0, 6)
    const num = parseInt(full, 16)
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255, 1]
  }

  function mixColor(a, b, t) {
    const ca = parseColor(a)
    const cb = parseColor(b)
    const r = Math.round(lerp(ca[0], cb[0], t))
    const g = Math.round(lerp(ca[1], cb[1], t))
    const bl = Math.round(lerp(ca[2], cb[2], t))
    const al = lerp(ca[3], cb[3], t)
    return al >= 0.999 ? `rgb(${r},${g},${bl})` : `rgba(${r},${g},${bl},${al.toFixed(3)})`
  }

  function withAlpha(color, alpha) {
    const [r, g, b] = parseColor(color)
    return `rgba(${r},${g},${b},${alpha.toFixed(3)})`
  }

  function isCenter2x2(gx, gy) {
    return (gx === -1 || gx === 0) && (gy === -1 || gy === 0)
  }

  // Euclidean radial distance from the exact center of the 2x2 ((-0.5, -0.5) in grid coordinates).
  // Yields friendly rounded pixel-circle rings instead of harsh square rings.
  function radialDistance(gx, gy) {
    const dx = gx + 0.5
    const dy = gy + 0.5
    return Math.hypot(dx, dy)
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
    } = opts
    if (alpha <= 0.004) return

    ctx.save()
    ctx.globalAlpha = alpha
    const cx = (gx + 0.5) * S
    const cy = (gy + 0.5) * S
    ctx.translate(cx + offsetX, cy + offsetY)
    ctx.scale(scale, scale)
    ctx.translate(-cx, -cy)

    tracePiece(ctx, gx, gy, S)

    if (shadow > 0) {
      ctx.shadowColor = `rgba(18,18,38,${(shadow * 0.28).toFixed(3)})`
      ctx.shadowBlur = 14 * shadow
      ctx.shadowOffsetY = 5 * shadow
    }

    ctx.fillStyle = fill
    ctx.fill()

    if (shadow > 0) {
      ctx.shadowColor = 'transparent'
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
    }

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

    const baseZoom = Math.min(width, height) / (2.82 * S)
    const farZoom = Math.min(width, height) / (8.4 * S)
    const baseStrokeAlpha = theme.isDark ? 0.48 : 0.36
    const baseStroke = withAlpha(theme.accent, baseStrokeAlpha)
    const baseLineWidth = 1.45

    // Smooth, zero-dead-time choreography
    const liftT = easeOutCubic(clamp((t - 650) / 380))
    const swapT = easeInOutCubic(clamp((t - 1030) / 1450))
    const dropT = easeOutCubic(clamp((t - 2480) / 420))
    const zoomOutT = easeInOutCubic(clamp((t - 2950) / 1350))
    const rippleT = t - 4200 // Starts immediately as zoom-out completes (~4.2s..7.0s)
    const zoomInT = easeInOutCubic(clamp((t - 7100) / 1450))

    let camScale = baseZoom
    if (t >= 2950 && t < 7100) {
      camScale = lerp(baseZoom, farZoom, zoomOutT)
    } else if (t >= 7100 && t < 8550) {
      camScale = lerp(farZoom, baseZoom, zoomInT)
    }

    let outerAlpha = 0
    if (t >= 2950 && t < 7100) {
      outerAlpha = easeOutCubic(clamp((t - 3050) / 950))
    } else if (t >= 7100 && t < 8550) {
      outerAlpha = 1 - easeInOutCubic(clamp((t - 7100) / 1050))
    }

    // Rose -> purple assimilation wave starts right as the center 2x2 lights up
    const harmonizeT = t >= 4200 && t < 7100
      ? easeInOutCubic(clamp((t - 4320) / 680))
      : t >= 7100
        ? 1
        : 0

    // Rounded radial wave front traveling smoothly outward from center 2x2 (dist 0.71) to edge (~5.2)
    const waveSpeed = 0.0022 // grid units per ms
    const waveCenter = rippleT >= 0 ? 0.55 + rippleT * waveSpeed : -10
    const waveHalfWidth = 1.05

    const slotX = 0
    const slotY = -1

    ctx.save()
    ctx.translate(width / 2, height / 2)
    ctx.scale(camScale, camScale)

    // 1. Surrounding interlocking lattice (drawn without shadowBlur for silky 60-120fps)
    if (outerAlpha > 0.008) {
      const outerStrokeW = baseLineWidth / Math.max(camScale / baseZoom, 0.52)
      for (let gy = -HALF_GRID; gy < HALF_GRID; gy++) {
        for (let gx = -HALF_GRID; gx < HALF_GRID; gx++) {
          if (isCenter2x2(gx, gy)) continue
          const dist = radialDistance(gx, gy)
          const wave = rippleT >= 0 ? smoothPulse(dist, waveCenter, waveHalfWidth) : 0
          // Soft circular vignette matching the rounded pixel-circle wave
          const distFade = clamp(1 - (dist - 1.4) * 0.17, 0.18, 1)
          const fill = wave > 0.005
            ? mixColor(theme.paper, theme.accent, wave * (theme.isDark ? 0.42 : 0.28))
            : theme.paper
          const stroke = wave > 0.005
            ? mixColor(theme.line, theme.accent, wave * 0.78)
            : theme.line

          drawPiece(gx, gy, {
            fill,
            stroke,
            lineWidth: outerStrokeW,
            alpha: outerAlpha * distFade * (0.78 + wave * 0.22),
          })
        }
      }
    }

    // 2. Stationary 3 pieces of center 2x2
    const centerWave = rippleT >= 0 ? smoothPulse(0.707, waveCenter, waveHalfWidth) : 0
    for (let gy = -1; gy <= 0; gy++) {
      for (let gx = -1; gx <= 0; gx++) {
        if (gx === slotX && gy === slotY) continue
        const fill = centerWave > 0.005
          ? mixColor(theme.tint, theme.accent, centerWave * (theme.isDark ? 0.5 : 0.36))
          : theme.tint
        const stroke = centerWave > 0.005
          ? mixColor(baseStroke, theme.accent, centerWave * 0.85)
          : baseStroke

        drawPiece(gx, gy, {
          fill,
          stroke,
          lineWidth: baseLineWidth,
        })
      }
    }

    // 3. Active slot: paired horizontal swap (old leaves LEFT, new enters RIGHT at exact same velocity)
    const travel = 2.9 * S
    const oldPresent = t < 2480
    const newPresent = t >= 1030

    if (t >= 950 && t < 2600 && swapT > 0.02 && swapT < 0.98) {
      ctx.save()
      tracePiece(ctx, slotX, slotY, S)
      ctx.setLineDash([4, 4])
      ctx.lineWidth = 1.2
      ctx.strokeStyle = withAlpha(theme.accent, 0.32)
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
        stroke: baseStroke,
        lineWidth: baseLineWidth,
        offsetX: dx,
        scale: liftScale,
        shadow: liftT * (1 - clamp((swapT - 0.65) / 0.35)),
        alpha: fadeOut,
      })
    }

    // Incoming piece: arrives soft rose, then assimilates seamlessly into EXACT base fill, stroke, and width
    if (newPresent) {
      const dx = (1 - swapT) * travel
      const elevated = 1 - dropT
      const pieceScale = lerp(1, 1.045, elevated)
      const fadeIn = easeOutCubic(clamp(swapT / 0.3))
      const roseFill = mixColor(theme.paper, theme.rose, theme.isDark ? 0.24 : 0.16)
      const targetFill = centerWave > 0.005
        ? mixColor(theme.tint, theme.accent, centerWave * (theme.isDark ? 0.5 : 0.36))
        : theme.tint
      const targetStroke = centerWave > 0.005
        ? mixColor(baseStroke, theme.accent, centerWave * 0.85)
        : baseStroke
      const fill = mixColor(roseFill, targetFill, harmonizeT)
      const stroke = mixColor(theme.rose, targetStroke, harmonizeT)
      const lineWidth = lerp(1.6, baseLineWidth, harmonizeT)

      drawPiece(slotX, slotY, {
        fill,
        stroke,
        lineWidth,
        offsetX: dx,
        scale: pieceScale,
        shadow: elevated,
        alpha: fadeIn,
      })
    }

    ctx.restore()
  }

  resize()
  if (reduce.matches) {
    renderAt(0)
  } else {
    const start = performance.now()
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
