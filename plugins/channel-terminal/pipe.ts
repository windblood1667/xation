import readline from 'node:readline'

import {
  AttachmentSession,
  attachedNotice,
  attachmentUsage,
  detachedAllNotice,
  detachedOneNotice,
  invalidAttachmentIndexNotice,
  noAttachmentsNotice,
} from './attachments.ts'
import { loadTuiConfig } from './config.ts'
import { terminalCopy } from './copy.ts'
import { messageOf } from './message.ts'
import {
  currentWorkspacePath,
  executeCommand,
  needsConfig,
  refreshModelState,
  setupFields,
  turn,
} from './shared.ts'
import type { Ask, SharedState } from './shared.ts'
import { createTurnView } from './view.ts'

export async function runPipe(shared: SharedState): Promise<void> {
  const { clients } = shared
  const loaded = loadTuiConfig()
  const language = loaded.config.language
  const copy = terminalCopy(language)
  const lines = readline.createInterface({ input: process.stdin, terminal: false })
  const iterator = lines[Symbol.asyncIterator]()
  const noApproval: Ask = async () => false
  const attachments = new AttachmentSession()

  async function nextText(): Promise<string | null> {
    for (;;) {
      const next = await iterator.next()
      if (next.done === true) return null
      const text = String(next.value).trim()
      if (text.length > 0) return text
    }
  }

  for (;;) {
    const text = await nextText()
    if (text === null) break

    if (text === '/attach' || text.startsWith('/attach ')) {
      const rest = text.slice('/attach'.length).trim()
      if (rest.length === 0) {
        process.stdout.write(`${attachmentUsage(language)}\n`)
      } else {
        try {
          const loadedImage = attachments.add(rest, currentWorkspacePath(), language)
          process.stdout.write(`${attachedNotice(language, loadedImage)}\n`)
        } catch (error) {
          process.stderr.write(`${messageOf(error)}\n`)
        }
      }
      continue
    }

    if (text === '/detach' || text.startsWith('/detach ')) {
      const arg = text.slice('/detach'.length).trim()
      if (attachments.count === 0) {
        process.stdout.write(`${noAttachmentsNotice(language)}\n`)
      } else if (arg.length === 0 || arg.toLowerCase() === 'all') {
        const removed = attachments.clear()
        process.stdout.write(`${detachedAllNotice(language, removed.length)}\n`)
      } else {
        const index = Number(arg)
        const removed = attachments.remove(index)
        if (removed === null) {
          process.stderr.write(`${invalidAttachmentIndexNotice(language, arg)}\n`)
        } else {
          process.stdout.write(
            `${detachedOneNotice(language, removed.image.name ?? removed.image.mimeType)}\n`,
          )
        }
      }
      continue
    }

    if (text.startsWith('/')) {
      try {
        const output = await executeCommand(shared, text, noApproval, undefined, copy)
        if (output !== null) {
          process.stdout.write(`${output}\n`)
          continue
        }
      } catch (error) {
        process.stderr.write(`${messageOf(error)}\n`)
        continue
      }
    }

    const images = attachments.take().map((entry) => entry.image)
    let pipeAnswer = ''
    try {
      const view = createTurnView((chunk) => process.stdout.write(chunk), language)
      view.begin()
      for await (const event of clients.loop.stream('turn', {
        text,
        language,
        ...(images.length === 0 ? {} : { images }),
      })) {
        const chunk = event as {
          type?: string
          text?: string
          name?: string
          output?: string
          id?: string
        }
        if (chunk.type === 'ask' && chunk.id !== undefined) {
          await clients.loop.call('answer', { id: chunk.id, value: copy.ask.pipelineCannotAsk })
          continue
        }
        if (chunk.type === 'approval' && chunk.id !== undefined) {
          await clients.loop.call('answer', { id: chunk.id, value: 'deny' })
          continue
        }
        if (chunk.type === 'text' || (chunk.type === 'compaction' && chunk.text)) {
          if (chunk.type === 'text') pipeAnswer += chunk.text ?? ''
          view.event({ type: 'text', text: chunk.text ?? '' })
        }
        if (chunk.type === 'tool') {
          view.event({ type: 'tool', name: chunk.name ?? '', output: chunk.output ?? '' })
        }
      }
      view.end()
      shared.lastAnswer = pipeAnswer.trim()
    } catch (error) {
      const message = messageOf(error)

      if (needsConfig(message) && clients.setup !== undefined) {
        const fields = await setupFields(clients, language)
        const answers: Record<string, string> = {}

        for (const field of fields) {
          process.stdout.write(`${field.label}${copy.pipe.promptSeparator}`)
          const answer = await nextText()
          if (answer === null) {
            process.stderr.write(`${copy.pipe.incompleteConfig}\n`)
            clients.close()
            process.exit(1)
          }
          answers[field.key] = answer
        }

        await clients.setup.call('submit', { values: answers, language })
        try {
          if (clients.modelProfiles !== undefined) {
            await clients.modelProfiles.call('testConnection', { timeoutMs: 15_000, language })
            await clients.settings.call('set', { key: 'model.verified', value: 'true' })
            await refreshModelState(shared)
          }
          process.stdout.write(`${copy.pipe.connected}\n`)
        } catch (connError) {
          process.stderr.write(`${copy.pipe.connectionFailed(messageOf(connError))}\n`)
          continue
        }
        await turn(
          clients,
          text,
          null,
          (chunk) => process.stdout.write(chunk),
          () => {},
          () => {},
          () => {},
          (agent) => {
            if (agent.phase === 'start') {
              process.stdout.write(`\n[agent ${agent.name}] ${agent.task ?? ''}\n`)
            }
            if (agent.phase === 'end') {
              process.stdout.write(`[agent ${agent.name}] ${agent.status ?? 'done'}\n`)
            }
          },
          (ask) => {
            void clients.loop.call('answer', { id: ask.id, value: copy.ask.pipelineCannotAsk })
          },
          (approval) => {
            void clients.loop.call('answer', { id: approval.id, value: 'deny' })
          },
          () => {},
          () => {},
          (event) => {
            if (event.text) process.stdout.write(event.text)
          },
          null,
          copy,
          undefined,
          images,
        )
        process.stdout.write('\n')
        continue
      }

      process.stderr.write(`${message}\n`)
    }
  }

  clients.close()
  process.exit(0)
}
