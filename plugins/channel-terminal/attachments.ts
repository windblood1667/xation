import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

import type {
  ImageAttachment,
  ImageMimeType,
} from './contracts/chat-model/types.ts'
import type { TuiLanguage } from '../../tui/src/index.ts'
import { UserFacingError } from './message.ts'

export const MAX_ATTACHMENTS = 4
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024
export const MAX_ATTACHMENT_TOTAL_BYTES = 10 * 1024 * 1024

export interface LoadedImage {
  readonly image: ImageAttachment
  readonly bytes: number
}

export interface ClipboardOptions {
  readonly platform?: NodeJS.Platform
  readonly spawn?: typeof spawnSync
  readonly tempRoot?: string
  readonly env?: NodeJS.ProcessEnv
}

interface AttachmentText {
  readonly usage: string
  readonly detachUsage: string
  readonly attached: (name: string, mimeType: string, kb: number) => string
  readonly limit: (max: number) => string
  readonly detachedAll: (count: number) => string
  readonly detachedOne: (name: string) => string
  readonly noAttachments: string
  readonly invalidIndex: (raw: string) => string
  readonly unreadable: (target: string, error: string) => string
  readonly notFile: (target: string) => string
  readonly tooLarge: (target: string, maxMb: number) => string
  readonly unsupported: (target: string) => string
  readonly clipboardFailed: string
  readonly imageCount: (count: number) => string
}

function attachmentText(language: TuiLanguage): AttachmentText {
  if (language === 'zh-CN') {
    return {
      usage: '用法：/attach <图片路径|clipboard>',
      detachUsage: '用法：/detach [序号|all]',
      attached: (name, mimeType, kb) => `已附加图片：${name}（${mimeType}，${kb} KB）`,
      limit: (max) => `一次最多附带 ${max} 张图片`,
      detachedAll: (count) => `已清空 ${count} 张待发送图片`,
      detachedOne: (name) => `已移除图片：${name}`,
      noAttachments: '还没有待发送图片；用 /attach 添加',
      invalidIndex: (raw) => `没有这张待发送图片：${raw}；用 /detach 查看并清空`,
      unreadable: (target, error) => `读取图片失败：${target}（${error}）。下一步：检查路径和权限`,
      notFile: (target) => `不是普通文件：${target}。下一步：指向一张图片文件`,
      tooLarge: (target, maxMb) =>
        `图片太大：${target}（上限 ${maxMb} MB）。下一步：压缩或裁剪后重试`,
      unsupported: (target) =>
        `不支持的图片格式：${target}。下一步：使用 PNG、JPEG、WebP 或 GIF`,
      clipboardFailed:
        '读取剪贴板图片失败。下一步：复制一张图片后重试，或改用 /attach <图片路径>',
      imageCount: (count) => `${count} 张图片`,
    }
  }

  return {
    usage: 'Usage: /attach <image-path|clipboard>',
    detachUsage: 'Usage: /detach [index|all]',
    attached: (name, mimeType, kb) => `Attached image: ${name} (${mimeType}, ${kb} KB)`,
    limit: (max) => `At most ${max} images can be attached at once`,
    detachedAll: (count) => `Cleared ${count} pending image(s)`,
    detachedOne: (name) => `Removed image: ${name}`,
    noAttachments: 'No pending images; add one with /attach',
    invalidIndex: (raw) => `No pending image at index ${raw}; use /detach to clear all`,
    unreadable: (target, error) =>
      `Failed to read image: ${target} (${error}). Next step: check the path and permissions`,
    notFile: (target) => `Not a regular file: ${target}. Next step: point to an image file`,
    tooLarge: (target, maxMb) =>
      `Image is too large: ${target} (limit ${maxMb} MB). Next step: compress or crop it`,
    unsupported: (target) =>
      `Unsupported image: ${target}. Next step: use PNG, JPEG, WebP, or GIF`,
    clipboardFailed:
      'Failed to read an image from the clipboard. Next step: copy an image and retry, or use /attach <path>',
    imageCount: (count) => `${count} image${count === 1 ? '' : 's'}`,
  }
}

export function attachmentUsage(language: TuiLanguage): string {
  return attachmentText(language).usage
}

export function attachmentDetachUsage(language: TuiLanguage): string {
  return attachmentText(language).detachUsage
}

export function attachmentCount(language: TuiLanguage, count: number): string {
  return attachmentText(language).imageCount(count)
}

export function attachedNotice(
  language: TuiLanguage,
  loaded: LoadedImage,
): string {
  const name = loaded.image.name ?? loaded.image.mimeType
  return attachmentText(language).attached(
    name,
    loaded.image.mimeType,
    Math.max(1, Math.ceil(loaded.bytes / 1024)),
  )
}

export function attachmentLimitNotice(language: TuiLanguage): string {
  return attachmentText(language).limit(MAX_ATTACHMENTS)
}

export function detachedAllNotice(language: TuiLanguage, count: number): string {
  return attachmentText(language).detachedAll(count)
}

export function detachedOneNotice(language: TuiLanguage, name: string): string {
  return attachmentText(language).detachedOne(name)
}

export function noAttachmentsNotice(language: TuiLanguage): string {
  return attachmentText(language).noAttachments
}

export function invalidAttachmentIndexNotice(
  language: TuiLanguage,
  raw: string,
): string {
  return attachmentText(language).invalidIndex(raw)
}

function startsWith(buffer: Buffer, bytes: readonly number[], offset = 0): boolean {
  if (buffer.length < offset + bytes.length) return false
  return bytes.every((byte, index) => buffer[offset + index] === byte)
}

function imageMime(buffer: Buffer): ImageMimeType | null {
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png'
  }
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (
    startsWith(buffer, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWith(buffer, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return 'image/gif'
  }
  if (
    startsWith(buffer, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(buffer, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return 'image/webp'
  }
  return null
}

export function imageFromBuffer(
  buffer: Buffer,
  name: string | undefined,
  language: TuiLanguage = 'en',
): LoadedImage {
  const label = name ?? 'image'
  if (buffer.length === 0) {
    throw new UserFacingError(attachmentText(language).unreadable(label, 'empty file'))
  }
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    throw new UserFacingError(
      attachmentText(language).tooLarge(label, MAX_ATTACHMENT_BYTES / (1024 * 1024)),
    )
  }
  const mimeType = imageMime(buffer)
  if (mimeType === null) {
    throw new UserFacingError(attachmentText(language).unsupported(label))
  }
  return {
    image: {
      mimeType,
      data: buffer.toString('base64'),
      ...(name === undefined || name.length === 0 ? {} : { name }),
    },
    bytes: buffer.length,
  }
}

function expandHome(input: string): string {
  if (input === '~') return os.homedir()
  if (input.startsWith('~/') || input.startsWith('~\\')) {
    return path.join(os.homedir(), input.slice(2))
  }
  return input
}

function stripQuotes(input: string): string {
  const trimmed = input.trim()
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

export function readImagePath(
  input: string,
  workspace: string,
  language: TuiLanguage = 'en',
): LoadedImage {
  const raw = stripQuotes(input)
  if (raw.length === 0) {
    throw new UserFacingError(attachmentText(language).usage)
  }
  const target = path.resolve(workspace, expandHome(raw))
  let stats: fs.Stats
  try {
    stats = fs.statSync(target)
  } catch (error) {
    throw new UserFacingError(
      attachmentText(language).unreadable(
        target,
        error instanceof Error ? error.message : String(error),
      ),
    )
  }
  if (!stats.isFile()) {
    throw new UserFacingError(attachmentText(language).notFile(target))
  }
  if (stats.size > MAX_ATTACHMENT_BYTES) {
    throw new UserFacingError(
      attachmentText(language).tooLarge(target, MAX_ATTACHMENT_BYTES / (1024 * 1024)),
    )
  }
  let buffer: Buffer
  try {
    buffer = fs.readFileSync(target)
  } catch (error) {
    throw new UserFacingError(
      attachmentText(language).unreadable(
        target,
        error instanceof Error ? error.message : String(error),
      ),
    )
  }
  return imageFromBuffer(buffer, path.basename(target), language)
}

export function loadAttachment(
  input: string,
  workspace: string,
  language: TuiLanguage,
): LoadedImage {
  const raw = stripQuotes(input)
  if (raw.toLowerCase() === 'clipboard') {
    return readClipboardImage({ language })
  }
  return readImagePath(raw, workspace, language)
}

export class AttachmentSession {
  private items: LoadedImage[] = []

  get count(): number {
    return this.items.length
  }

  add(input: string, workspace: string, language: TuiLanguage): LoadedImage {
    if (this.items.length >= MAX_ATTACHMENTS) {
      throw new UserFacingError(attachmentLimitNotice(language))
    }
    const loaded = loadAttachment(input, workspace, language)
    if (this.items.reduce((total, item) => total + item.bytes, loaded.bytes) > MAX_ATTACHMENT_TOTAL_BYTES) {
      throw new UserFacingError(
        attachmentText(language).tooLarge(language === 'zh-CN' ? '图片总大小' : 'Combined images', MAX_ATTACHMENT_TOTAL_BYTES / (1024 * 1024)),
      )
    }
    this.items.push(loaded)
    return loaded
  }

  remove(index: number): LoadedImage | null {
    if (!Number.isInteger(index) || index < 1 || index > this.items.length) return null
    return this.items.splice(index - 1, 1)[0] ?? null
  }

  clear(): LoadedImage[] {
    const removed = [...this.items]
    this.items = []
    return removed
  }

  take(): LoadedImage[] {
    return this.clear()
  }
}

interface SpawnOutput {
  readonly status: number | null
  readonly stdout?: Buffer | string
  readonly stderr?: Buffer | string
  readonly error?: Error
}

function outputBuffer(output: SpawnOutput['stdout']): Buffer | null {
  if (output instanceof Buffer && output.length > 0) return output
  if (typeof output === 'string' && output.length > 0) return Buffer.from(output)
  return null
}

function errorText(output: SpawnOutput): string {
  if (output.error !== undefined) return output.error.message
  if (output.stderr instanceof Buffer) return output.stderr.toString('utf8').trim()
  return typeof output.stderr === 'string' ? output.stderr.trim() : ''
}

export function readClipboardImage(
  options: ClipboardOptions & { readonly language?: TuiLanguage } = {},
): LoadedImage {
  const platform = options.platform ?? process.platform
  const spawn = options.spawn ?? spawnSync
  const language = options.language ?? 'en'
  const tempRoot = options.tempRoot ?? os.tmpdir()
  const tempDir = fs.mkdtempSync(path.join(tempRoot, 'xation-clipboard-'))

  const run = (
    command: string,
    args: readonly string[],
    extra: { readonly env?: NodeJS.ProcessEnv; readonly encoding?: 'utf8' | 'buffer' } = {},
  ): SpawnOutput =>
    spawn(command, [...args], {
      encoding: extra.encoding === 'buffer' ? 'buffer' : 'utf8',
      timeout: 10_000,
      ...(extra.env === undefined ? {} : { env: extra.env }),
    }) as SpawnOutput

  try {
    if (platform === 'darwin') {
      const target = path.join(tempDir, 'clipboard.png')
      const escaped = target.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      const script = [
        `set outFile to POSIX file "${escaped}"`,
        'try',
        '  set pngData to the clipboard as «class PNGf»',
        'on error',
        '  error "clipboard has no image"',
        'end try',
        'set fileRef to open for access outFile with write permission',
        'set eof fileRef to 0',
        'write pngData to fileRef',
        'close access fileRef',
      ].join('\n')
      const result = run('osascript', ['-e', script])
      if (result.error !== undefined || result.status !== 0 || !fs.existsSync(target)) {
        throw new UserFacingError(attachmentText(language).clipboardFailed)
      }
      return readImagePath(target, tempDir, language)
    }

    if (platform === 'win32') {
      const target = path.join(tempDir, 'clipboard.png')
      const script = [
        'Add-Type -AssemblyName System.Windows.Forms',
        'Add-Type -AssemblyName System.Drawing',
        '$img = [System.Windows.Forms.Clipboard]::GetImage()',
        'if ($null -eq $img) { exit 2 }',
        '$img.Save($env:XATION_CLIPBOARD_TARGET, [System.Drawing.Imaging.ImageFormat]::Png)',
      ].join('; ')
      const result = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        env: { ...process.env, XATION_CLIPBOARD_TARGET: target },
      })
      if (result.error !== undefined || result.status !== 0 || !fs.existsSync(target)) {
        throw new UserFacingError(attachmentText(language).clipboardFailed)
      }
      return readImagePath(target, tempDir, language)
    }

    if (platform === 'linux') {
      const commands: ReadonlyArray<{ readonly command: string; readonly args: readonly string[] }> = [
        { command: 'wl-paste', args: ['--no-newline', '--type', 'image/png'] },
        { command: 'xclip', args: ['-selection', 'clipboard', '-t', 'image/png', '-o'] },
      ]
      let lastError = attachmentText(language).clipboardFailed
      for (const entry of commands) {
        const result = run(entry.command, entry.args, { encoding: 'buffer' })
        if (result.error === undefined && result.status === 0) {
          const buffer = outputBuffer(result.stdout)
          if (buffer !== null) {
            return imageFromBuffer(buffer, 'clipboard.png', language)
          }
        } else {
          const detail = errorText(result)
          if (detail.length > 0) lastError = detail
        }
      }
      throw new UserFacingError(
        `${attachmentText(language).clipboardFailed}${lastError.length > 0 ? ` (${lastError})` : ''}`,
      )
    }

    throw new UserFacingError(attachmentText(language).clipboardFailed)
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}
