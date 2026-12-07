export interface SseSplit {
  readonly events: string[]
  readonly rest: string
}

export function parseSseEvents(buffer: string): SseSplit {
  const events: string[] = []
  let rest = buffer
  let boundary = rest.indexOf('\n\n')

  while (boundary !== -1) {
    const block = rest.slice(0, boundary)
    rest = rest.slice(boundary + 2)

    const payload = block
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n')

    if (payload.length > 0) events.push(payload)
    boundary = rest.indexOf('\n\n')
  }

  return { events, rest }
}
