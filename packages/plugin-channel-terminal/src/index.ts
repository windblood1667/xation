import { createInterface, type Interface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'

import type { Plugin } from '@plugagent/kernel'

export interface Channel {
  readonly interactive: boolean
  readLine(prompt: string): Promise<string | null>
  write(text: string): void
  endTurn(): void
}

export interface TerminalChannelOptions {
  readonly input?: Readable
  readonly output?: Writable
}

export interface TerminalChannelPlugin extends Plugin, Channel {
  deactivate(): Promise<void>
}

export function createTerminalChannel(options: TerminalChannelOptions = {}): TerminalChannelPlugin {
  const input = options.input ?? process.stdin
  const output = options.output ?? process.stdout
  const interactive = (output as { isTTY?: boolean }).isTTY === true

  let reader: Interface | undefined
  let iterator: AsyncIterator<string> | undefined

  function ensureReader(): AsyncIterator<string> {
    if (iterator !== undefined) return iterator

    reader = createInterface({ input, crlfDelay: Infinity, terminal: false })
    iterator = reader[Symbol.asyncIterator]()
    return iterator
  }

  async function readLine(prompt: string): Promise<string | null> {
    output.write(prompt)
    const next = await ensureReader().next()
    return next.done === true ? null : next.value
  }

  function write(text: string): void {
    output.write(text)
  }

  function endTurn(): void {
    output.write('\n')
  }

  async function deactivate(): Promise<void> {
    reader?.close()
    reader = undefined
    iterator = undefined
  }

  return {
    manifest: {
      name: 'channel-terminal',
      version: '0.0.1',
      provides: { channel: '1.0.0' },
    },
    interactive,
    readLine,
    write,
    endTurn,
    deactivate,
    activate(ctx) {
      ctx.provide('channel', { interactive, readLine, write, endTurn } satisfies Channel)
    },
  }
}
