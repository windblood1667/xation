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
  const elbow = [[-26,-44],[-16,-44],[-16,34],[26,34],[26,44],[-26,44]]
  const wing = [[-19,-3.5],[-11,-7],[-7,-3.5],[-3,0],[-11,7],[-27,0]]
  const suffixes = ['ight','ive','ife']
  function color(hex,alpha) {
    return hex+Math.round(255*alpha).toString(16).padStart(2,'0')
  }
  return function draw(ctx, seconds, variant = 'blue', target = null) {
    const [background, ink, accent] = themes[variant] ?? themes.blue
    const {width, height} = ctx.canvas
    const progress = (a,b) => ease(clamp((seconds-a)/(b-a)))
    const push = progress(1.57,2.23)
    const divide = progress(2.03,2.72)
    const flip = progress(2.41,3.16)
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
    const morph = progress(2.65,3.16)
    const bend = progress(2.33,2.65)
    for (const sign of [-1,1]) {
      if (sign===1 && !divide) continue
      ctx.save()
      ctx.translate(x+sign*mix(48,27,morph)*divide,-sign*6*Math.sin(Math.PI*divide))
      ctx.scale(sign===1 ? Math.cos(Math.PI*divide) : 1,1)
      ctx.rotate(-Math.PI/4*Math.sin(Math.PI*flip))
      ctx.fillStyle = accent
      if (bend<1) {
        ctx.globalAlpha = 1-bend
        ctx.fillText('L',-cell/2,44)
      }
      if (bend>0) {
        ctx.globalAlpha = bend
        ctx.beginPath()
        elbow.forEach(([a,b],j) => ctx.lineTo(mix(a,wing[j][0],morph),mix(b,wing[j][1],morph)))
        ctx.closePath(); ctx.fill()
      }
      ctx.restore()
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
    ctx.font = `116px ${font}`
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
