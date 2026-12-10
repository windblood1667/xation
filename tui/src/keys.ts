export type Key =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'enter' }
  | { readonly type: 'backspace' }
  | { readonly type: 'delete' }
  | { readonly type: 'left' }
  | { readonly type: 'right' }
  | { readonly type: 'up' }
  | { readonly type: 'down' }
  | { readonly type: 'pageup' }
  | { readonly type: 'pagedown' }
  | { readonly type: 'home' }
  | { readonly type: 'end' }
  | { readonly type: 'ctrl-home' }
  | { readonly type: 'ctrl-end' }
  | { readonly type: 'ctrl-l' }
  | { readonly type: 'ctrl-c' }
  | { readonly type: 'ctrl-d' }
  | { readonly type: 'ctrl'; readonly key: string }
  | { readonly type: 'shift-tab' }
  | { readonly type: 'mouse'; readonly x: number; readonly y: number; readonly button: number }
  | { readonly type: 'move'; readonly x: number; readonly y: number }
  | { readonly type: 'wheel'; readonly direction: 'up' | 'down'; readonly x: number; readonly y: number }
  | { readonly type: 'escape' }

const SEQUENCES: ReadonlyArray<{ readonly text: string; readonly key: Key }> = [
  { text: '\x1b[A', key: { type: 'up' } },
  { text: '\x1b[B', key: { type: 'down' } },
  { text: '\x1b[C', key: { type: 'right' } },
  { text: '\x1b[D', key: { type: 'left' } },
  { text: '\x1b[3~', key: { type: 'delete' } },
  { text: '\x1b[5~', key: { type: 'pageup' } },
  { text: '\x1b[6~', key: { type: 'pagedown' } },
  { text: '\x1b[H', key: { type: 'home' } },
  { text: '\x1b[F', key: { type: 'end' } },
  { text: '\x1b[1~', key: { type: 'home' } },
  { text: '\x1b[4~', key: { type: 'end' } },
  { text: '\x1b[1;5H', key: { type: 'ctrl-home' } },
  { text: '\x1b[1;5F', key: { type: 'ctrl-end' } },
  { text: '\x1b[Z', key: { type: 'shift-tab' } },
]

export function parseKeys(chunk: Buffer | string): Key[] {
  const input = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
  const characters = Array.from(input)
  const keys: Key[] = []

  let index = 0
  while (index < characters.length) {
    const rest = characters.slice(index).join('')
    const mouse = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(rest)

    if (mouse !== null) {
      const button = Number(mouse[1])
      if (mouse[4] === 'M' && button === 0) {
        keys.push({ type: 'mouse', x: Number(mouse[2]), y: Number(mouse[3]), button })
      } else if (mouse[4] === 'M' && button === 35) {
        keys.push({ type: 'move', x: Number(mouse[2]), y: Number(mouse[3]) })
      } else if (mouse[4] === 'M' && (button === 64 || button === 65)) {
        keys.push({
          type: 'wheel',
          direction: button === 64 ? 'up' : 'down',
          x: Number(mouse[2]),
          y: Number(mouse[3]),
        })
      }
      index += Array.from(mouse[0]).length
      continue
    }

    const sequence = SEQUENCES.find((entry) => rest.startsWith(entry.text))

    if (sequence !== undefined) {
      keys.push(sequence.key)
      index += Array.from(sequence.text).length
      continue
    }

    const character = characters[index]
    if (character === undefined) break

    switch (character) {
      case '\x1b':
        keys.push({ type: 'escape' })
        break
      case '\r':
      case '\n':
        keys.push({ type: 'enter' })
        break
      case '\x7f':
      case '\b':
        keys.push({ type: 'backspace' })
        break
      case '\x03':
        keys.push({ type: 'ctrl-c' })
        break
      case '\x04':
        keys.push({ type: 'ctrl-d' })
        break
      case '\x0c':
        keys.push({ type: 'ctrl-l' })
        break
      default:
        if (character.charCodeAt(0) >= 1 && character.charCodeAt(0) <= 26) {
          keys.push({ type: 'ctrl', key: String.fromCharCode(character.charCodeAt(0) + 96) })
        } else {
          keys.push({ type: 'text', text: character })
        }
    }

    index += 1
  }

  return keys
}
