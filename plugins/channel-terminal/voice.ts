import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export class VoiceError extends Error {
  readonly kind = 'voice'
  constructor(message: string) {
    super(message)
    this.name = 'VoiceError'
  }
}

export interface RecorderCommand {
  readonly program: string
  readonly args: readonly string[]
}

export interface VoiceEndpoint {
  readonly baseUrl: string
  readonly apiKey: string
  readonly model: string
}

export interface VoiceRecordingSession {
  readonly filePath: string
  stop(signal: AbortSignal): Promise<string>
  cancel(): void
}

const DEFAULT_TRANSCRIBE_MODEL = 'whisper-1'
const TRANSCRIBE_TIMEOUT_MS = 30_000
const RECORDER_STOP_TIMEOUT_MS = 4_000

export function wrapVoiceTranscript(text: string): string {
  const cleaned = text.trim()
  if (cleaned.length === 0) return ''
  return `<voice>${cleaned}</voice>`
}

export function insertTextAtCursor(
  current: string,
  cursor: number,
  insertion: string,
): { readonly text: string; readonly cursor: number } {
  const pos = Math.max(0, Math.min(cursor, current.length))
  const text = `${current.slice(0, pos)}${insertion}${current.slice(pos)}`
  return { text, cursor: pos + insertion.length }
}

function defaultExists(program: string): boolean {
  if (path.isAbsolute(program)) return existsSync(program)
  const envPath = process.env['PATH'] ?? ''
  const sep = process.platform === 'win32' ? ';' : ':'
  const exts = process.platform === 'win32' ? ['', '.exe', '.cmd'] : ['']
  for (const dir of envPath.split(sep)) {
    if (dir.length === 0) continue
    for (const ext of exts) {
      if (existsSync(path.join(dir, `${program}${ext}`))) return true
    }
  }
  return false
}

export function buildRecorderCommand(
  platform: NodeJS.Platform,
  outputPath: string,
  exists: (program: string) => boolean = defaultExists,
): RecorderCommand {
  if (platform === 'darwin') {
    if (exists('rec')) {
      return { program: 'rec', args: ['-q', '-r', '16000', '-c', '1', '-b', '16', outputPath] }
    }
    if (exists('ffmpeg')) {
      return {
        program: 'ffmpeg',
        args: ['-y', '-loglevel', 'error', '-f', 'avfoundation', '-i', ':0', '-ar', '16000', '-ac', '1', outputPath],
      }
    }
    throw new VoiceError('未找到录音工具（请安装 sox 或 ffmpeg）')
  }
  if (platform === 'linux') {
    if (exists('arecord')) {
      return { program: 'arecord', args: ['-q', '-f', 'S16_LE', '-r', '16000', '-c', '1', '-t', 'wav', outputPath] }
    }
    if (exists('rec')) {
      return { program: 'rec', args: ['-q', '-r', '16000', '-c', '1', '-b', '16', outputPath] }
    }
    if (exists('ffmpeg')) {
      return {
        program: 'ffmpeg',
        args: ['-y', '-loglevel', 'error', '-f', 'pulse', '-i', 'default', '-ar', '16000', '-ac', '1', outputPath],
      }
    }
    throw new VoiceError('未找到录音工具（请安装 arecord、sox 或 ffmpeg）')
  }
  if (platform === 'win32') {
    if (exists('ffmpeg')) {
      return {
        program: 'ffmpeg',
        args: ['-y', '-loglevel', 'error', '-f', 'dshow', '-i', 'audio=default', '-ar', '16000', '-ac', '1', outputPath],
      }
    }
    throw new VoiceError('Windows 录音需要安装 ffmpeg 并确保默认麦克风可用')
  }
  throw new VoiceError(`当前平台（${platform}）暂不支持直接录音`)
}

export function resolveVoiceEndpoint(
  settings: Readonly<Record<string, string>>,
  active: { readonly baseUrl: string; readonly apiKey: string },
): VoiceEndpoint | null {
  const baseUrl = (settings['voice.baseUrl']?.trim() || active.baseUrl.trim()).replace(/\/+$/, '')
  const apiKey = settings['voice.apiKey']?.trim() || active.apiKey.trim()
  const model = settings['voice.model']?.trim() || DEFAULT_TRANSCRIBE_MODEL
  if (baseUrl.length === 0 || apiKey.length === 0) return null
  return { baseUrl, apiKey, model }
}

export function startVoiceRecording(
  platform: NodeJS.Platform = process.platform,
  exists: (program: string) => boolean = defaultExists,
): VoiceRecordingSession {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'xation-voice-'))
  const filePath = path.join(dir, 'recording.wav')
  const command = buildRecorderCommand(platform, filePath, exists)
  let child: ChildProcess | null = null
  let stderr = ''
  let closed = false

  try {
    child = spawn(command.program, [...command.args], { stdio: ['ignore', 'ignore', 'pipe'] })
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw new VoiceError(`启动录音失败：${error instanceof Error ? error.message : String(error)}`)
  }

  child.stderr?.on('data', (chunk: Buffer) => {
    if (stderr.length < 512) stderr += chunk.toString('utf8')
  })

  const exitPromise = new Promise<void>((resolve, reject) => {
    if (child === null) {
      resolve()
      return
    }
    child.once('error', (error) => {
      closed = true
      reject(new VoiceError(`录音进程出错：${error.message}`))
    })
    child.once('close', () => {
      closed = true
      resolve()
    })
  })

  return {
    filePath,
    async stop(signal: AbortSignal): Promise<string> {
      signal.throwIfAborted()
      if (child !== null && !closed) {
        try {
          child.kill(platform === 'win32' ? 'SIGTERM' : 'SIGINT')
        } catch {
          // 进程可能已先退出，继续等待 close 并检查输出文件
        }
        const timer = setTimeout(() => {
          if (child !== null && !closed) {
            try {
              child.kill('SIGKILL')
            } catch {
              // 已退出则忽略
            }
          }
        }, RECORDER_STOP_TIMEOUT_MS)
        try {
          await exitPromise
        } finally {
          clearTimeout(timer)
        }
      }
      if (!existsSync(filePath)) {
        rmSync(dir, { recursive: true, force: true })
        const detail = stderr.trim()
        throw new VoiceError(detail.length > 0 ? `未录到音频：${detail}` : '未录到音频文件')
      }
      return filePath
    },
    cancel(): void {
      if (child !== null && !closed) {
        try {
          child.kill('SIGKILL')
        } catch {
          // 已退出则忽略
        }
      }
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

export function cleanupVoiceFile(filePath: string): void {
  const dir = path.dirname(filePath)
  if (path.basename(dir).startsWith('xation-voice-')) {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function transcribeAudioFile(
  filePath: string,
  endpoint: VoiceEndpoint,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  signal.throwIfAborted()
  if (!existsSync(filePath)) {
    throw new VoiceError(`找不到音频文件：${filePath}`)
  }
  const bytes = readFileSync(filePath)
  const form = new FormData()
  form.append('model', endpoint.model)
  form.append('file', new Blob([bytes], { type: 'audio/wav' }), path.basename(filePath))

  const url = `${endpoint.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${endpoint.apiKey}` },
    body: form,
    signal: AbortSignal.any([signal, AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS)]),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    const detail = body.trim().slice(0, 160)
    throw new VoiceError(
      detail.length > 0
        ? `语音转写失败（HTTP ${response.status}）：${detail}`
        : `语音转写失败（HTTP ${response.status}）`,
    )
  }
  const data = (await response.json()) as { readonly text?: unknown }
  if (typeof data.text !== 'string') {
    throw new VoiceError('语音转写返回格式无效（缺少 text 字段）')
  }
  return data.text.trim()
}
