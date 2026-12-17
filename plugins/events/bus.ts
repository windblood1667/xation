export interface Event {
  readonly topic: string
  readonly payload: unknown
  readonly at: number
}

interface Subscriber {
  readonly topics: readonly string[]
  readonly queue: Event[]
  wake: (() => void) | null
}

function matches(pattern: string, topic: string): boolean {
  if (pattern === '*') return true
  if (pattern.endsWith('.*')) return topic.startsWith(pattern.slice(0, -1))
  return pattern === topic
}

export function createBus() {
  const subscribers = new Set<Subscriber>()

  return {
    publish(input: { topic: string; payload?: unknown }): { delivered: number } {
      const event: Event = {
        topic: input.topic,
        payload: input.payload ?? null,
        at: Date.now(),
      }

      let delivered = 0
      for (const subscriber of subscribers) {
        if (!subscriber.topics.some((pattern) => matches(pattern, event.topic))) continue
        if (subscriber.queue.length >= 512) {
          throw new Error('事件订阅者消费过慢。下一步：检查诊断插件')
        }
        subscriber.queue.push(event)
        delivered += 1
        const wake = subscriber.wake
        subscriber.wake = null
        wake?.()
      }

      return { delivered }
    },

    async *subscribe(input: { topics?: readonly string[] }, signal?: AbortSignal): AsyncIterable<Event> {
      const subscriber: Subscriber = {
        topics: input.topics ?? ['*'],
        queue: [],
        wake: null,
      }
      const wake = () => subscriber.wake?.()
      signal?.addEventListener('abort', wake, { once: true })
      subscribers.add(subscriber)

      try {
        while (!signal?.aborted) {
          if (subscriber.queue.length === 0) {
            await new Promise<void>((resolve) => {
              subscriber.wake = resolve
            })
          }

          while (subscriber.queue.length > 0) {
            const next = subscriber.queue.shift()
            if (next !== undefined) yield next
          }
        }
      } finally {
        signal?.removeEventListener('abort', wake)
        subscribers.delete(subscriber)
      }
    },
  }
}
