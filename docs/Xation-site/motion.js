// A single time-based drawing for the live intro and the 60 fps end slate.
const drawXation = (() => {
  const blue = '#7175ff'
  const ink = '#141429'
  const clamp = x => Math.max(0, Math.min(1, x))
  const ease = x => x * x * x * (10 + x * (6 * x - 15))
  const mix = (a, b, t) => a + (b - a) * t
  const wordmark = [
    [0,new Path2D('M0 0 L12 0 L37 35 L62 0 L74 0 L43 43 L76 88 L63.5 88 L37 51 L10.5 88 L-2 88 L31 43 Z')],
    [83,new Path2D('M56 25 H66 V88 H56 V77 C51 85 42 89.5 31.5 89.5 C13.5 89.5 0 75 0 56.5 C0 38 13.5 23.5 31.5 23.5 C42 23.5 51 28 56 36 Z M10.3 56.5 C10.3 70.3 20 80.2 33.1 80.2 C46.3 80.2 56 70.3 56 56.5 C56 42.7 46.3 32.8 33.1 32.8 C20 32.8 10.3 42.7 10.3 56.5 Z')],
    [162,new Path2D('M13 7 H23 V25 H43 V34 H23 V67 C23 76 27 79.5 35 79.5 H43 V88 H34 C20 88 13 82 13 68 V34 H0 V25 H13 Z')],
    [220,new Path2D('M0 25 H10 V88 H0 Z M5 -3 L13 5 L5 13 L-3 5 Z')],
    [246,new Path2D('M0 56.5 C0 37.9 14.2 23.5 33.3 23.5 C52.4 23.5 66.6 37.9 66.6 56.5 C66.6 75.1 52.4 89.5 33.3 89.5 C14.2 89.5 0 75.1 0 56.5 Z M10.3 56.5 C10.3 70.2 20.3 80.2 33.3 80.2 C46.3 80.2 56.3 70.2 56.3 56.5 C56.3 42.8 46.3 32.8 33.3 32.8 C20.3 32.8 10.3 42.8 10.3 56.5 Z')],
    [328,new Path2D('M0 25 H10 V35 C14.5 28 22 23.5 32.8 23.5 C48 23.5 58 33.5 58 50.8 V88 H48 V52 C48 39.3 41.7 32.8 30.7 32.8 C18.6 32.8 10 41.5 10 55 V88 H0 Z')],
  ]
  const i = wordmark[3][1]
  const t = wordmark[2][1]
  const h = new Path2D('M0 0H10V35C14.5 28 22 23.5 32.8 23.5C48 23.5 58 33.5 58 50.8V88H48V52C48 39.3 41.7 32.8 30.7 32.8C18.6 32.8 10 41.5 10 55V88H0Z')
  const g = new Path2D('M56 25H66V84C66 105 54 116 32 116C19 116 10 112 3 105L9 98C15 104 23 107 32 107C48 107 56 99 56 85V76C51 84 42 88 31 88C13 88 0 74 0 56C0 38 13 23.5 31 23.5C42 23.5 51 28 56 36Z M10 56C10 70 20 79 33 79C46 79 56 70 56 56C56 42 46 33 33 33C20 33 10 42 10 56Z')
  const v = new Path2D('M0 25H11L32 76L53 25H64L37 88H27Z')
  const f = new Path2D('M12 88V34H0V25H12V20Q12 -2 34 -2H43V7H35Q22 7 22 20V25H42V34H22V88Z')
  const e = new Path2D('M10 60C11 73 20 81 33 81Q46 81 53 72L60 78Q51 90 33 90C13 90 0 76 0 57C0 38 13 23.5 32 23.5C52 23.5 64 38 63 60Z M10 52H53C52 40 44 32 32 32C20 32 12 40 10 52Z')
  const suffixes = [[[0,i],[25,g],[109,h],[179,t]], [[0,i],[22,v],[92,e]], [[0,i],[23,f],[73,e]]]
  const arm = new Path2D('M0 0H26L46 26 30 45Z')
  const core = new Path2D('M53 27 79 53 53 79 27 53Z M53 38.7 38.7 53 53 67.3 67.3 53Z')
  // The extra vertices slide onto the four edges, keeping the elbow continuous.
  const elbow = [[-26,-44],[-16,-44],[-16,34],[26,34],[26,44],[-26,44]]
  const wing = [[-19,-3.5],[-11,-7],[-7,-3.5],[-3,0],[-11,7],[-27,0]]
  return function draw(ctx, seconds) {
    const {width, height} = ctx.canvas
    const progress = (a,b) => ease(clamp((seconds-a)/(b-a)))
    const push = progress(2.04,2.97)
    const divide = progress(2.82,3.6)
    const flip = progress(3.18,4.25)
    const lock = progress(4.82,5.95)
    const lens = 2.06 + 1.40*push - .88*divide + 1.25*flip - 2.26*lock
    ctx.save()
    ctx.fillStyle = blue
    ctx.fillRect(0,0,width,height)
    ctx.translate(width/2,height/2)
    const scale = Math.min(width/1024,height/576)*lens
    ctx.scale(scale,scale)
    ctx.translate(-212.5*lock,0)
    const x = -113*(1-push)
    if (seconds < 2.76) {
      ctx.save()
      ctx.translate(x+39,-44)
      ctx.beginPath(); ctx.rect(-3,-17,239,144); ctx.clip()
      suffixes.forEach((letters,index) => {
        const enter = index ? progress(index*.78-.20,index*.78+.29) : 1
        const exit = index===2 ? progress(2.13,2.72) : progress(index*.78+.57,index*.78+1.06)
        ctx.save()
        ctx.globalAlpha = enter*(1-exit)
        ctx.translate(0,141*(1-enter-exit))
        ctx.fillStyle = ink
        for (const [dx,glyph] of letters) {
          ctx.save(); ctx.translate(dx,0); ctx.fill(glyph,'evenodd'); ctx.restore()
        }
        ctx.restore()
      })
      ctx.restore()
    }
    const morph = progress(3.54,4.25)
    for (const sign of [-1,1]) {
      if (sign===1 && !divide) continue
      ctx.save()
      ctx.translate(x+sign*mix(48,27,morph)*divide,-sign*11*Math.sin(Math.PI*divide))
      ctx.scale(sign===1 ? Math.cos(Math.PI*divide) : 1,1)
      ctx.rotate(-Math.PI/4*Math.sin(Math.PI*flip))
      ctx.fillStyle = ink
      ctx.beginPath()
      elbow.forEach(([a,b],j) => ctx.lineTo(mix(a,wing[j][0],morph),mix(b,wing[j][1],morph)))
      ctx.closePath(); ctx.fill(); ctx.restore()
    }
    const reveal = progress(4.1,4.89)
    if (reveal) {
      ctx.save()
      ctx.rotate((1-reveal)*Math.PI/4)
      ctx.scale(reveal,reveal); ctx.translate(-53,-53)
      ctx.fillStyle=ink; ctx.fill(core,'evenodd'); ctx.restore()
    }
    const unfold = progress(4.26,5.19)
    if (unfold) for (const sx of [-1,1]) for (const sy of [-1,1]) {
      ctx.save(); ctx.scale(sx,sy); ctx.globalAlpha=unfold
      ctx.translate(-53-30*(1-unfold),-53-39*(1-unfold))
      ctx.fillStyle=ink; ctx.fill(arm); ctx.restore()
    }
    for (const [j,[dx,glyph]] of wordmark.entries()) {
      const amount=progress(5.19+j*.055,5.85+j*.055)
      if (!amount) continue
      ctx.save(); ctx.globalAlpha=amount; ctx.translate(93+dx-110*(1-lock), -44+18*(1-amount)); ctx.fillStyle=ink
      ctx.fill(glyph,'evenodd'); ctx.restore()
    }
    ctx.restore()
  }
})()
