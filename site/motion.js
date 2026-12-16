// Seconds drive both the browser animation and the frame-by-frame video export.
const drawXation = (() => {
  const themes = {
    blue: ['#7175ff', '#141429', '#141429'],
    ink: ['#151519', '#f4f4fc', '#a5a8ff'],
    paper: ['#f8f8fa', '#212134', '#5054d8'],
  }
  const clamp = x => Math.max(0, Math.min(1, x))
  const ease = x => x*x*x*(10+x*(6*x-15))
  const mix = (a,b,t) => a+(b-a)*t
  const font = '"Maple Mono Normal", Menlo, Consolas, monospace'
  const arm = new Path2D('M0 0H26L46 26 30 45Z')
  const core = new Path2D('M53 27 79 53 53 79 27 53Z M53 38.7 38.7 53 53 67.3 67.3 53Z')
  const wing = [[-19,-3.5],[-11,-7],[-7,-3.5],[-3,0],[-11,7],[-27,0]]
  const suffixes = ['ight','ive','ife']
  function color(hex,alpha) {
    return hex+Math.round(255*alpha).toString(16).padStart(2,'0')
  }
  // Exact Maple Mono Medium L (1000-unit em), centered on its ink box.
  const G = (x,y) => [-40.74 + x*.12, 44.4 - y*.12]
  function pathOf(commands) {
    const path = new Path2D()
    for (const c of commands) {
      if (c[0] === 'M') path.moveTo(...G(c[1],c[2]))
      else if (c[0] === 'Q') path.quadraticCurveTo(...G(c[1],c[2]), ...G(c[3],c[4]))
      else if (c[0] === 'L') path.lineTo(...G(c[1],c[2]))
      else if (c[0] === 'Z') path.closePath()
    }
    return path
  }
  const glyphPath = pathOf([
    ['M',216,0], ['Q',170,0,148.5,22], ['Q',127,44,127,89], ['L',127,688],
    ['Q',127,715,139.5,727.5], ['Q',152,740,178,740], ['Q',205,740,217.5,727.5],
    ['Q',230,715,230,688], ['L',230,145], ['Q',230,122,241,111],
    ['Q',252,100,275,100], ['L',502,100], ['Q',525,100,538.5,86.5],
    ['Q',552,73,552,50], ['Q',552,27,538.5,13.5], ['Q',525,0,502,0], ['Z'],
  ])
  const topCutY = -36
  const rightCutX = 17
  const topUnits = (44.4 - topCutY) / .12
  const rightUnits = (rightCutX + 40.74) / .12
  const topCap = pathOf([
    ['M',127,topUnits], ['L',127,688], ['Q',127,715,139.5,727.5], ['Q',152,740,178,740],
    ['Q',205,740,217.5,727.5], ['Q',230,715,230,688], ['L',230,topUnits], ['Z'],
  ])
  const footCap = pathOf([
    ['M',rightUnits,100], ['L',502,100], ['Q',525,100,538.5,86.5], ['Q',552,73,552,50],
    ['Q',552,27,538.5,13.5], ['Q',525,0,502,0], ['L',rightUnits,0], ['Z'],
  ])
  const outerChip = pathOf([
    ['M',216,0], ['Q',170,0,148.5,22], ['Q',127,44,127,89], ['L',127,0], ['Z'],
  ])
  const innerChip = pathOf([
    ['M',230,145], ['Q',230,122,241,111], ['Q',252,100,275,100], ['L',230,100], ['Z'],
  ])
  const cutL = [[-25.5,topCutY],[-13.14,topCutY],[-13.14,32.4],[rightCutX,32.4],[rightCutX,44.4],[-25.5,44.4]]
  const chips = [
    {path: topCap, center: [-19.32,-40.2], release: 2.11, vx: -34, vy: 300, spin: -1.8},
    {path: footCap, center: [21.25,38.4], release: 2.19, vx: 10, vy: 280, spin: 1.8},
    {path: outerChip, center: [-20.16,39.06], release: 2.27, vx: -10, vy: 320, spin: -2.0},
    {path: innerChip, center: [-10.44,29.7], release: 2.31, vx: 50, vy: 260, spin: 1.8},
  ]
  return function draw(ctx, seconds, variant = 'blue', target = null) {
    const [background, ink, accent] = themes[variant] ?? themes.blue
    const {width, height} = ctx.canvas
    const progress = (a,b) => ease(clamp((seconds-a)/(b-a)))
    const push = progress(1.57,2.02)
    const divide = progress(2.48,2.90)
    const flip = progress(2.58,3.16)
    const lock = progress(3.31,4.27)
    const lens = .68 + .78*push + .24*progress(2.36,3.19) - 1.11*lock
    const dock = target ? progress(4.18,5.04) : 0
    const uncover = target ? progress(4.34,5.02) : 0
    const scale = Math.min(width/(width < height ? 680 : 1024),height/576)*lens
    ctx.save()
    ctx.clearRect(0,0,width,height)
    ctx.fillStyle = color(background,1-uncover)
    ctx.fillRect(0,0,width,height)
    const x0 = width/2 - 229*scale*lock
    ctx.translate(mix(x0,target?.x ?? x0,dock), mix(height/2,target?.y ?? height/2,dock))
    const size = mix(scale,target?.scale ?? scale,dock)
    ctx.scale(size,size)
    ctx.font = `120px ${font}`
    ctx.textAlign = 'left'
    const cell = ctx.measureText('L').width
    const x = -2*cell*(1-push)
    if (seconds < 1.98) {
      ctx.save()
      ctx.translate(x+cell/2,0)
      // A stationary alpha ramp fades moving glyphs, including the descender of g.
      const fade = ctx.createLinearGradient(0,-99,0,124)
      for (const [stop,alpha] of [[0,0],[.08,.17],[.22,1],[.78,1],[.92,.17],[1,0]]) {
        fade.addColorStop(stop,color(ink,alpha))
      }
      ctx.fillStyle = fade
      suffixes.forEach((text,index) => {
        const enter = index ? progress(index*.56-.19,index*.56+.19) : 1
        const exit = index===2 ? progress(1.5,1.97) : progress(index*.56+.37,index*.56+.75)
        ctx.globalAlpha = enter*(1-exit)
        ctx.fillText(text,0,44+163*(1-enter-exit))
      })
      ctx.restore()
    }
    const morph = progress(2.74,3.16)
    for (const sign of [-1,1]) {
      if (sign===1 && !divide) continue
      ctx.save()
      ctx.translate(x+sign*mix(48,27,morph)*divide,-sign*6*Math.sin(Math.PI*divide))
      ctx.scale(sign===1 ? Math.cos(Math.PI*divide) : 1,1)
      ctx.rotate(-Math.PI/4*Math.sin(Math.PI*flip))
      ctx.fillStyle = accent
      if (divide === 0) {
        ctx.translate(4.74*(1-push), -0.4*(1-push))
        if (seconds < 2.11) {
          ctx.fill(glyphPath)
        } else if (seconds < 2.19) {
          ctx.save(); ctx.beginPath(); ctx.rect(-80, topCutY, 160, 200); ctx.clip()
          ctx.fill(glyphPath); ctx.restore()
        } else if (seconds < 2.27) {
          ctx.save(); ctx.beginPath(); ctx.rect(-80, topCutY, 80 + rightCutX, 200); ctx.clip()
          ctx.fill(glyphPath); ctx.restore()
        } else {
          ctx.beginPath()
          cutL.forEach(([px,py],j) => j ? ctx.lineTo(px,py) : ctx.moveTo(px,py))
          ctx.closePath(); ctx.fill()
        }
      } else {
        ctx.beginPath()
        cutL.forEach(([a,b],j) => ctx.lineTo(mix(a,wing[j][0],morph),mix(b,wing[j][1],morph)))
        ctx.closePath(); ctx.fill()
      }
      ctx.restore()
    }
    for (const chip of chips) {
      const dt = seconds - chip.release
      if (dt <= 0 || dt > .95) continue
      const alpha = 1 - clamp((dt - .46) / .48)
      ctx.save()
      ctx.translate(chip.center[0] + chip.vx*dt, chip.center[1] + chip.vy*dt*dt)
      ctx.rotate(chip.spin*dt)
      ctx.translate(-chip.center[0], -chip.center[1])
      ctx.globalAlpha = alpha
      ctx.fillStyle = accent
      ctx.fill(chip.path)
      ctx.restore()
    }
    const blade = (x1,y1,x2,y2,alpha) => {
      if (alpha <= 0) return
      ctx.save()
      ctx.strokeStyle = ink
      ctx.globalAlpha = alpha * .16
      ctx.lineWidth = 4.5
      ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke()
      ctx.globalAlpha = alpha
      ctx.lineWidth = 1.45
      ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke()
      ctx.fillStyle = ink
      ctx.beginPath(); ctx.arc(x2,y2,2.2,0,Math.PI*2); ctx.fill()
      ctx.restore()
    }
    if (seconds >= 2.03 && seconds <= 2.13) {
      const y = mix(-53, topCutY, progress(2.03,2.11))
      blade(-33,y,-6,y,clamp((seconds-2.03)/.03)*clamp((2.13-seconds)/.03))
    }
    if (seconds >= 2.11 && seconds <= 2.21) {
      const bx = mix(34, rightCutX, progress(2.11,2.19))
      blade(bx,25,bx,51,clamp((seconds-2.11)/.03)*clamp((2.21-seconds)/.03))
    }
    if (seconds >= 2.19 && seconds <= 2.29) {
      const corner = progress(2.19,2.27)
      const x = mix(-33, -25.5, corner)
      const y = mix(33.72, 44.4, corner)
      blade(-33,44.4,x,44.4,clamp((seconds-2.19)/.03)*clamp((2.29-seconds)/.03))
      blade(x,y,x,51,clamp((seconds-2.19)/.03)*clamp((2.29-seconds)/.03))
    }
    const reveal = progress(3.02,3.53)
    if (reveal) {
      ctx.save(); ctx.rotate((1-reveal)*Math.PI/4)
      ctx.scale(reveal,reveal); ctx.translate(-53,-53)
      ctx.fillStyle=accent; ctx.fill(core,'evenodd'); ctx.restore()
    }
    const unfold = progress(3.13,3.76)
    if (unfold) for (const sx of [-1,1]) for (const sy of [-1,1]) {
      ctx.save(); ctx.scale(sx,sy); ctx.globalAlpha=unfold
      ctx.translate(-53-17*(1-unfold),-53-22*(1-unfold))
      ctx.fillStyle=accent; ctx.fill(arm); ctx.restore()
    }
    ctx.font = `400 116px ${font}`
    const advance = ctx.measureText('X').width
    ctx.fillStyle = ink
    for (const [j,glyph] of [...'Xation'].entries()) {
      const amount=progress(3.62+j*.043,4.09+j*.043)
      if (!amount) continue
      ctx.globalAlpha=amount
      ctx.fillText(glyph,90+j*advance,42+10*(1-amount))
    }
    ctx.restore()
  }
})()
