import { messageOf } from '../message.ts'
import {
  cleanupVoiceFile,
  insertTextAtCursor,
  resolveVoiceEndpoint,
  startVoiceRecording,
  transcribeAudioFile,
  wrapVoiceTranscript,
} from '../voice.ts'
import type { VoiceRecordingSession } from '../voice.ts'
import type { InteractiveContext } from './context.ts'

const RECORDED_DISPLAY_MS = 3_000
const BLINK_INTERVAL_MS = 450

export interface VoiceController {
  toggle(): void
  cancel(): void
  transcribeFile(filePath: string): Promise<void>
  isRecording(): boolean
  dispose(): void
}

export function createVoiceController(ctx: InteractiveContext): VoiceController {
  let session: VoiceRecordingSession | null = null
  let abort: AbortController | null = null
  let recordedTimer: ReturnType<typeof setTimeout> | null = null
  let blinkTimer: ReturnType<typeof setInterval> | null = null

  function clearRecordedTimer(): void {
    if (recordedTimer !== null) {
      clearTimeout(recordedTimer)
      recordedTimer = null
    }
  }

  function stopBlink(): void {
    if (blinkTimer !== null) {
      clearInterval(blinkTimer)
      blinkTimer = null
    }
  }

  function startBlink(): void {
    stopBlink()
    blinkTimer = setInterval(() => {
      ctx.set({ type: 'animation.frame', frame: ctx.state.animationFrame + 1 })
    }, BLINK_INTERVAL_MS)
  }

  function insertWrappedTranscript(rawText: string): void {
    const wrapped = wrapVoiceTranscript(rawText)
    if (wrapped.length === 0) return
    const next = insertTextAtCursor(ctx.editor.text, ctx.editor.cursor, wrapped)
    ctx.editor = { ...ctx.editor, text: next.text, cursor: next.cursor, historyIndex: -1, draft: null }
    ctx.set({ type: 'input', text: next.text })
    ctx.set({ type: 'cursor', cursor: next.cursor })
  }

  function showRecordedState(): void {
    clearRecordedTimer()
    ctx.set({ type: 'voice', voice: 'recorded' })
    recordedTimer = setTimeout(() => {
      recordedTimer = null
      if (session === null && abort === null && ctx.state.voice === 'recorded') {
        ctx.set({ type: 'voice', voice: 'idle' })
      }
    }, RECORDED_DISPLAY_MS)
  }

  async function runTranscribe(filePath: string, cleanup: boolean): Promise<void> {
    const endpoint = resolveVoiceEndpoint(ctx.settingsValues, ctx.shared.modelState.active)
    if (endpoint === null) {
      if (cleanup) cleanupVoiceFile(filePath)
      ctx.set({ type: 'voice', voice: 'idle' })
      ctx.renderer.notify(
        ctx.tuiConfig.language === 'zh-CN'
          ? '请先配置模型提供商或 voice.baseUrl / voice.apiKey'
          : 'Configure a model provider or voice.baseUrl / voice.apiKey first',
        'input',
      )
      return
    }
    const controller = new AbortController()
    abort = controller
    ctx.set({ type: 'voice', voice: 'transcribing' })
    try {
      const text = await transcribeAudioFile(filePath, endpoint, controller.signal)
      insertWrappedTranscript(text)
      showRecordedState()
    } catch (error) {
      if (controller.signal.aborted) {
        ctx.set({ type: 'voice', voice: 'idle' })
        return
      }
      ctx.set({ type: 'voice', voice: 'idle' })
      ctx.renderer.notify(messageOf(error), 'input')
    } finally {
      if (abort === controller) abort = null
      if (cleanup) cleanupVoiceFile(filePath)
    }
  }

  function stopAndTranscribe(): void {
    const activeSession = session
    if (activeSession === null) return
    session = null
    stopBlink()
    const controller = new AbortController()
    abort = controller
    ctx.set({ type: 'voice', voice: 'transcribing' })
    void activeSession
      .stop(controller.signal)
      .then((filePath) => runTranscribe(filePath, true))
      .catch((error: unknown) => {
        if (abort === controller) abort = null
        if (!controller.signal.aborted) ctx.renderer.notify(messageOf(error), 'input')
        ctx.set({ type: 'voice', voice: 'idle' })
      })
  }

  function start(): void {
    clearRecordedTimer()
    try {
      session = startVoiceRecording()
    } catch (error) {
      ctx.set({ type: 'voice', voice: 'idle' })
      ctx.renderer.notify(messageOf(error), 'input')
      return
    }
    ctx.set({ type: 'voice', voice: 'recording' })
    startBlink()
  }

  function toggle(): void {
    if (session !== null) {
      stopAndTranscribe()
      return
    }
    if (abort !== null) return
    start()
  }

  function cancel(): void {
    clearRecordedTimer()
    stopBlink()
    if (session !== null) {
      session.cancel()
      session = null
    }
    if (abort !== null) {
      abort.abort()
      abort = null
    }
    if (ctx.state.voice !== 'idle') {
      ctx.set({ type: 'voice', voice: 'idle' })
    }
  }

  async function transcribeFile(filePath: string): Promise<void> {
    if (session !== null || abort !== null) return
    clearRecordedTimer()
    await runTranscribe(filePath, false)
  }

  return {
    toggle,
    cancel,
    transcribeFile,
    isRecording: () => session !== null,
    dispose: cancel,
  }
}
