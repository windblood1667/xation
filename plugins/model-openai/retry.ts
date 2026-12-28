export const DEFAULT_MAX_RETRIES = 2
export const DEFAULT_BASE_RETRY_MS = 500
export const MAX_RETRY_DELAY_MS = 10_000
export const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504])

export type SleepImpl = (ms: number, signal: AbortSignal) => Promise<void>

export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException('已取消', 'AbortError'))
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new DOMException('已取消', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export function retryDelayMs(
  response: Response | undefined,
  attempt: number,
  baseRetryMs: number,
): number {
  const retryAfter = response?.headers.get('retry-after')
  if (retryAfter !== null && retryAfter !== undefined) {
    const seconds = Number(retryAfter.trim())
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(MAX_RETRY_DELAY_MS, Math.ceil(seconds * 1000))
    }
  }
  return Math.min(MAX_RETRY_DELAY_MS, baseRetryMs * 2 ** attempt)
}
