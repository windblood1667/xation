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
  | { readonly type: 'drag'; readonly x: number; readonly y: number }
  | { readonly type: 'release'; readonly x: number; readonly y: number }
  | { readonly type: 'move'; readonly x: number; readonly y: number }
  | { readonly type: 'wheel'; readonly direction: 'up' | 'down'; readonly x: number; readonly y: number }
  | { readonly type: 'escape' }

export interface ParsedKeyChunk {
  readonly keys: Key[]
  readonly pending: string
}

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

function isCsiBody(code: number): boolean {
  return code >= 0x20 && code <= 0x3f
}

function isCsiFinal(code: number): boolean {
  return code >= 0x40 && code <= 0x7e
}

const PASTE_START = '\x1b[200~'
const PASTE_END = '\x1b[201~'

function normalizePaste(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
}

export function parseKeyChunk(input: string, final = false): ParsedKeyChunk {
  const characters = Array.from(input)
  const keys: Key[] = []

  let index = 0
  while (index < characters.length) {
    const rest = characters.slice(index).join('')

    if (rest.startsWith(PASTE_START)) {
      const end = rest.indexOf(PASTE_END, PASTE_START.length)
      if (end < 0) {
        if (!final) return { keys, pending: rest }
        const body = normalizePaste(rest.slice(PASTE_START.length))
        if (body.length > 0) keys.push({ type: 'text', text: body })
        return { keys, pending: '' }
      }
      const body = normalizePaste(rest.slice(PASTE_START.length, end))
      if (body.length > 0) keys.push({ type: 'text', text: body })
      index += Array.from(rest.slice(0, end + PASTE_END.length)).length
      continue
    }

    const mouse = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(rest)

    if (mouse !== null) {
      const button = Number(mouse[1])
      const x = Number(mouse[2])
      const y = Number(mouse[3])
      if (mouse[4] === 'M' && button === 0) {
        keys.push({ type: 'mouse', x, y, button })
      } else if (mouse[4] === 'M' && button === 32) {
        keys.push({ type: 'drag', x, y })
      } else if (mouse[4] === 'M' && button === 35) {
        keys.push({ type: 'move', x, y })
      } else if (mouse[4] === 'M' && (button === 64 || button === 65)) {
        keys.push({
          type: 'wheel',
          direction: button === 64 ? 'up' : 'down',
          x,
          y,
        })
      } else if (mouse[4] === 'm' && button === 0) {
        keys.push({ type: 'release', x, y })
      }
      index += mouse[0].length
      continue
    }

    const sequence = SEQUENCES.find((entry) => rest.startsWith(entry.text))

    if (sequence !== undefined) {
      keys.push(sequence.key)
      index += Array.from(sequence.text).length
      continue
    }

    if (rest.startsWith('\x1b[')) {
      let end = 2
      while (end < rest.length) {
        const code = rest.charCodeAt(end)
        if (isCsiFinal(code)) break
        if (!isCsiBody(code)) break
        end += 1
      }

      const code = rest.charCodeAt(end)
      if (end < rest.length && isCsiFinal(code)) {
        // 未识别的控制序列也必须整体吞掉，不能把参数漏进输入框。
        index += end + 1
        continue
      }
      if (end < rest.length) {
        keys.push({ type: 'escape' })
        index += 1
        continue
      }
      if (!final) return { keys, pending: rest }
      return { keys, pending: '' }
    }

    if (rest.startsWith('\x1b]')) {
      const bell = rest.indexOf('\x07', 2)
      const terminator = rest.indexOf('\x1b\\', 2)
      const ends = [bell, terminator].filter((position) => position >= 0)
      if (ends.length > 0) {
        const end = Math.min(...ends)
        index += end + (rest.startsWith('\x1b\\', end) ? 2 : 1)
        continue
      }
      if (!final) return { keys, pending: rest }
      return { keys, pending: '' }
    }

    if (rest.startsWith('\x1bO')) {
      if (rest.length < 3) {
        if (!final) return { keys, pending: rest }
        return { keys, pending: '' }
      }
      index += 3
      continue
    }

    if (rest === '\x1b') {
      if (!final) return { keys, pending: rest }
      keys.push({ type: 'escape' })
      index += 1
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

  return { keys, pending: '' }
}

export function parseKeys(chunk: Buffer | string): Key[] {
  const input = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
  return parseKeyChunk(input, true).keys
}
