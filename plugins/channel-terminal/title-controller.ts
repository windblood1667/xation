import path from 'node:path'

import {
  encodeTerminalTitle,
  formatTerminalTitle,
  resetTerminalTitle,
  resolveTitleBarStyle,
} from '../../tui/src/index.ts'
import type { LayoutStyle, TitleBarState } from '../../tui/src/index.ts'

export interface TitleSnapshot {
  readonly state: TitleBarState
  readonly cwd?: string
  readonly model?: string
}

export interface TitleController {
  update: (snapshot: TitleSnapshot) => void
  refresh: () => void
  dispose: () => void
}

const SPINNER_INTERVAL_MS = 160

export function createTitleController(
  write: (text: string) => void,
  tty: boolean,
  getStyle: () => LayoutStyle | undefined,
): TitleController {
  let current: TitleSnapshot = { state: 'idle' }
  let frameIndex = 0
  let lastWritten: string | null = null
  let wroteAny = false
  let timer: ReturnType<typeof setInterval> | null = null
  let disposed = false

  const stopTimer = (): void => {
    if (timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }

  const clearTitle = (): void => {
    if (wroteAny && lastWritten !== '') {
      write(resetTerminalTitle())
      lastWritten = ''
    }
  }

  const emit = (): void => {
    if (!tty || disposed) return
    const style = getStyle()
    const resolved = resolveTitleBarStyle(style)
    if (!resolved.enabled) {
      stopTimer()
      clearTitle()
      return
    }
    const cwdBase = current.cwd ? path.basename(current.cwd) || current.cwd : ''
    const title = formatTerminalTitle(
      {
        state: current.state,
        cwd: cwdBase,
        ...(current.model === undefined ? {} : { model: current.model }),
        frameIndex,
      },
      style,
    )
    if (title !== lastWritten) {
      write(encodeTerminalTitle(title))
      lastWritten = title
      wroteAny = true
    }
  }

  const syncTimer = (): void => {
    const resolved = resolveTitleBarStyle(getStyle())
    if (!tty || disposed || !resolved.enabled || current.state !== 'working') {
      stopTimer()
      return
    }
    if (timer === null) {
      timer = setInterval(() => {
        frameIndex += 1
        emit()
      }, SPINNER_INTERVAL_MS)
      // Never keep the Node process alive solely for a tab title animation.
      timer.unref?.()
    }
  }

  return {
    update: (snapshot) => {
      if (snapshot.state !== current.state) {
        frameIndex = 0
      }
      current = snapshot
      emit()
      syncTimer()
    },
    refresh: () => {
      emit()
      syncTimer()
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      stopTimer()
      if (tty && wroteAny) {
        write(resetTerminalTitle())
        lastWritten = ''
      }
    },
  }
}
