import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { spawnSync } from 'node:child_process'

import {
  MAX_ATTACHMENT_BYTES,
  AttachmentSession,
  attachmentCount,
  imageFromBuffer,
  readClipboardImage,
  readImagePath,
} from '../attachments.ts'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=',
  'base64',
)

test('attachments: 按文件真实字节识别 PNG/JPEG/GIF/WebP', () => {
  assert.equal(imageFromBuffer(PNG, 'a.png').image.mimeType, 'image/png')
  assert.equal(
    imageFromBuffer(Buffer.from([0xff, 0xd8, 0xff, 0x00]), 'a.jpg').image.mimeType,
    'image/jpeg',
  )
  assert.equal(
    imageFromBuffer(Buffer.from('GIF89a123', 'ascii'), 'a.gif').image.mimeType,
    'image/gif',
  )
  assert.equal(
    imageFromBuffer(Buffer.from('RIFF0000WEBP', 'ascii'), 'a.webp').image.mimeType,
    'image/webp',
  )
})

test('attachments: 读取图片路径并拒绝伪装格式和超大文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-attach-'))
  const good = path.join(dir, 'screen.png')
  const bad = path.join(dir, 'not-image.png')
  fs.writeFileSync(good, PNG)
  fs.writeFileSync(bad, 'plain text', 'utf8')

  try {
    const loaded = readImagePath('screen.png', dir, 'zh-CN')
    assert.equal(loaded.image.mimeType, 'image/png')
    assert.equal(loaded.image.name, 'screen.png')
    assert.equal(loaded.image.data, PNG.toString('base64'))
    assert.throws(() => readImagePath('not-image.png', dir, 'zh-CN'), /不支持的图片格式/)
    assert.throws(
      () => imageFromBuffer(Buffer.alloc(MAX_ATTACHMENT_BYTES + 1, 0), 'big.png', 'zh-CN'),
      /图片太大/,
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('attachments: Linux 剪贴板通过 wl-paste 或 xclip 读取', () => {
  const fakeSpawn = ((command: string) => {
    if (command === 'wl-paste') {
      return {
        status: 0,
        stdout: PNG,
        stderr: Buffer.alloc(0),
        pid: 1,
        output: [null, PNG, Buffer.alloc(0)],
        signal: null,
      }
    }
    return {
      status: 1,
      stdout: Buffer.alloc(0),
      stderr: Buffer.from('missing'),
      pid: 1,
      output: [null, Buffer.alloc(0), Buffer.from('missing')],
      signal: null,
    }
  }) as unknown as typeof spawnSync

  const loaded = readClipboardImage({
    platform: 'linux',
    spawn: fakeSpawn,
    language: 'en',
  })
  assert.equal(loaded.image.mimeType, 'image/png')
  assert.equal(loaded.image.name, 'clipboard.png')
})

test('attachments: 剪贴板没有图片时给出下一步', () => {
  const fakeSpawn = (() => ({
    status: 1,
    stdout: Buffer.alloc(0),
    stderr: Buffer.from('no image'),
    pid: 1,
    output: [null, Buffer.alloc(0), Buffer.from('no image')],
    signal: null,
  })) as unknown as typeof spawnSync

  assert.throws(
    () =>
      readClipboardImage({
        platform: 'linux',
        spawn: fakeSpawn,
        language: 'zh-CN',
      }),
    /下一步/,
  )
  assert.equal(attachmentCount('en', 1), '1 image')
  assert.equal(attachmentCount('zh-CN', 2), '2 张图片')
})

test('attachments: 待发送会话限制数量，并可移除或一次取走', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-attach-session-'))
  fs.writeFileSync(path.join(dir, 'screen.png'), PNG)

  try {
    const session = new AttachmentSession()
    for (let index = 0; index < 4; index += 1) {
      session.add('screen.png', dir, 'zh-CN')
    }
    assert.equal(session.count, 4)
    assert.throws(() => session.add('screen.png', dir, 'zh-CN'), /最多/)

    assert.equal(session.remove(0), null)
    assert.equal(session.remove(5), null)
    assert.equal(session.remove(2)?.image.name, 'screen.png')
    assert.equal(session.count, 3)

    const taken = session.take()
    assert.equal(taken.length, 3)
    assert.equal(session.count, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
