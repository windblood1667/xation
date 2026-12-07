export interface SseSplit {
  readonly events: string[]
  readonly rest: string
}

const BOUNDARY = /\r?\n\r?\n/

function dataPayload(block: string): string {
  return block
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart())
    .join('\n')
}

export function parseSseEvents(buffer: string): SseSplit {
  const events: string[] = []
  let rest = buffer

  for (;;) {
    const boundary = BOUNDARY.exec(rest)
    if (boundary === null) break

    const block = rest.slice(0, boundary.index)
    rest = rest.slice(boundary.index + boundary[0].length)

    const payload = dataPayload(block)
    if (payload.length > 0) events.push(payload)
  }

  return { events, rest }
}
