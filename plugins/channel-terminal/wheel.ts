const FRAME_MS = 8

export function createWheelScroll(paint: (position: number) => void) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: number | null = null
  let displayed = 0

  function tick(): void {
    timer = null
    const next = pending
    pending = null
    if (next === null || next === displayed) return
    displayed = next
    timer = setTimeout(tick, FRAME_MS)
    paint(next)
  }

  function close(): void {
    if (timer !== null) clearTimeout(timer)
    timer = null
    pending = null
  }

  return {
    move(direction: 'up' | 'down', current: number, limit: number): void {
      const position = Math.min(pending ?? current, limit)
      const next = Math.max(0, Math.min(limit, position + (direction === 'up' ? 3 : -3)))
      if (timer !== null) {
        pending = next
        return
      }
      if (next === current) return
      displayed = next
      timer = setTimeout(tick, FRAME_MS)
      paint(next)
    },
    flush(): void {
      const next = pending
      close()
      if (next !== null && next !== displayed) paint(next)
    },
    close,
  }
}
