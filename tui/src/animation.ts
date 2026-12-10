export interface ScanAnimation {
  readonly base: (text: string) => string
  readonly highlight: (text: string) => string
  readonly band?: number
}

/**
 * Paint a moving highlight across text. The band wraps around the end so the
 * shimmer never pauses at the boundary.
 */
export function animateScan(text: string, frame: number, options: ScanAnimation): string {
  const characters = Array.from(text)
  if (characters.length === 0) return ''

  const length = characters.length
  const band = Math.max(1, Math.floor(options.band ?? 1))
  const head = ((Math.trunc(frame) % length) + length) % length

  return characters
    .map((character, index) => {
      const distance = (index - head + length) % length
      return distance < band ? options.highlight(character) : options.base(character)
    })
    .join('')
}
