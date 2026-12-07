import type { Event } from '../events/bus.ts'

export interface Recorder {
  record(event: Event): void
  recent(limit?: number): readonly Event[]
  count(): number
}

export function createRecorder(limit = 200): Recorder {
  const events: Event[] = []

  return {
    record(event) {
      events.push(event)
      if (events.length > limit) events.shift()
    },
    recent(limit = 20) {
      return events.slice(-limit)
    },
    count() {
      return events.length
    },
  }
}
