import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  applyEvent,
  createRenderer,
  DEFAULT_THEME_LAYOUT,
  initialState,
  parseLayoutTheme,
} from '../../../tui/src/index.ts'
import {
  buildRecorderCommand,
  insertTextAtCursor,
  resolveVoiceEndpoint,
  transcribeAudioFile,
  VoiceError,
  wrapVoiceTranscript,
} from '../voice.ts'

test('voice: wrapVoiceTranscript 使用 <voice>...</voice> 包裹并忽略空白', () => {
  assert.equal(wrapVoiceTranscript('  帮我查一下日志  '), '<voice>帮我查一下日志</voice>')
  assert.equal(wrapVoiceTranscript('   '), '')
})

test('voice: insertTextAtCursor 在当前光标位置继续插入并更新光标', () => {
  const mid = insertTextAtCursor('开头结尾', 2, '<voice>中间</voice>')
  assert.equal(mid.text, '开头<voice>中间</voice>结尾')
  assert.equal(mid.cursor, 2 + '<voice>中间</voice>'.length)

  const clamped = insertTextAtCursor('abc', 99, '<voice>x</voice>')
  assert.equal(clamped.text, 'abc<voice>x</voice>')
})

test('voice: buildRecorderCommand 识别各平台录音工具并在缺失时报错', () => {
  assert.equal(buildRecorderCommand('darwin', '/tmp/a.wav', (p) => p === 'rec').program, 'rec')
  assert.equal(buildRecorderCommand('darwin', '/tmp/a.wav', (p) => p === 'ffmpeg').program, 'ffmpeg')
  assert.equal(buildRecorderCommand('linux', '/tmp/a.wav', (p) => p === 'arecord').program, 'arecord')
  assert.equal(buildRecorderCommand('win32', '/tmp/a.wav', (p) => p === 'ffmpeg').program, 'ffmpeg')
  assert.throws(() => buildRecorderCommand('linux', '/tmp/a.wav', () => false), VoiceError)
  assert.throws(() => buildRecorderCommand('win32', '/tmp/a.wav', () => false), VoiceError)
})

test('voice: resolveVoiceEndpoint 优先使用 voice.* 覆盖，缺省回退活动连接', () => {
  assert.deepEqual(
    resolveVoiceEndpoint({}, { baseUrl: 'https://api.example/v1/', apiKey: 'sk-active' }),
    { baseUrl: 'https://api.example/v1', apiKey: 'sk-active', model: 'whisper-1' },
  )
  assert.deepEqual(
    resolveVoiceEndpoint(
      { 'voice.baseUrl': 'https://stt.example/v1', 'voice.apiKey': 'sk-stt', 'voice.model': 'my-stt' },
      { baseUrl: 'https://api.example/v1', apiKey: 'sk-active' },
    ),
    { baseUrl: 'https://stt.example/v1', apiKey: 'sk-stt', model: 'my-stt' },
  )
  assert.equal(resolveVoiceEndpoint({}, { baseUrl: '', apiKey: '' }), null)
})

test('voice: transcribeAudioFile 发送 multipart 并返回文本，HTTP 错误不泄漏密钥', async (context) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'xation-voice-test-'))
  context.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'sample.wav')
  writeFileSync(file, Buffer.from('RIFFfake'))

  let seenUrl = ''
  let seenAuth = ''
  const text = await transcribeAudioFile(
    file,
    { baseUrl: 'https://stt.example/v1', apiKey: 'sk-secret-value', model: 'whisper-1' },
    new AbortController().signal,
    async (url, init) => {
      seenUrl = String(url)
      seenAuth = new Headers(init?.headers).get('Authorization') ?? ''
      return new Response(JSON.stringify({ text: '  你好世界  ' }), { status: 200 })
    },
  )
  assert.equal(seenUrl, 'https://stt.example/v1/audio/transcriptions')
  assert.equal(seenAuth, 'Bearer sk-secret-value')
  assert.equal(text, '你好世界')

  await assert.rejects(
    () =>
      transcribeAudioFile(
        file,
        { baseUrl: 'https://stt.example/v1', apiKey: 'sk-secret-value', model: 'whisper-1' },
        new AbortController().signal,
        async () => new Response('bad audio', { status: 400 }),
      ),
    (error: unknown) => {
      assert.ok(error instanceof VoiceError)
      assert.ok(!error.message.includes('sk-secret-value'))
      return true
    },
  )
})

test('voice: 主题通过布局树组件槽位决定是否常驻显示 voice 按钮', () => {
  const themeWithVoice = parseLayoutTheme({
    version: 1,
    name: 'with-voice',
    root: {
      type: 'column',
      children: [
        { type: 'component', component: 'transcript', grow: 1 },
        { type: 'component', component: 'voice', height: 'auto' },
        { type: 'component', component: 'composer', height: 'auto' },
        { type: 'component', component: 'statusline', height: 1 },
      ],
    },
  })
  assert.equal(themeWithVoice.name, 'with-voice')
  const themeWithoutVoice = parseLayoutTheme({
    version: 1,
    name: 'without-voice',
    root: {
      type: 'column',
      children: [
        { type: 'component', component: 'transcript', grow: 1 },
        { type: 'component', component: 'composer', height: 'auto' },
        { type: 'component', component: 'statusline', height: 1 },
      ],
    },
  })
  let withoutBuf = ''
  const withoutRenderer = createRenderer(
    { columns: 80, rows: 16, write: (chunk) => { withoutBuf += chunk } },
    { themeLayout: themeWithoutVoice },
  )
  withoutRenderer.render(initialState('fullscreen'))
  assert.ok(!withoutBuf.includes('voice'))
  withoutRenderer.close()
})

test('voice: TUI 边框渲染 voice / recording 闪烁 / recorded 状态并支持点击命中', () => {
  const themeWithVoice = parseLayoutTheme({
    version: 1,
    name: 'with-voice',
    root: {
      type: 'column',
      children: [
        { type: 'component', component: 'transcript', grow: 1 },
        { type: 'component', component: 'voice', height: 'auto' },
        { type: 'component', component: 'composer', height: 'auto' },
        { type: 'component', component: 'statusline', height: 1 },
      ],
    },
  })
  let buf = ''
  const renderer = createRenderer(
    {
      columns: 80,
      rows: 16,
      write: (chunk) => {
        buf += chunk
      },
    },
    { themeLayout: themeWithVoice },
  )

  let state = initialState('fullscreen')
  renderer.render(state)
  assert.ok(buf.includes('voice'))

  buf = ''
  state = applyEvent(state, { type: 'voice', voice: 'recording' })
  state = applyEvent(state, { type: 'animation.frame', frame: 0 })
  renderer.render(state)
  assert.ok(buf.includes('●') && buf.includes('recording'))

  buf = ''
  state = applyEvent(state, { type: 'animation.frame', frame: 1 })
  renderer.render(state)
  assert.ok(buf.includes('○') && buf.includes('recording'))

  buf = ''
  state = applyEvent(state, { type: 'voice', voice: 'recorded' })
  renderer.render(state)
  assert.ok(buf.includes('recorded'))

  // 上边框位于屏幕底部上方第 3 行（输入框 3 行 + 状态栏 1 行）
  let hitCount = 0
  for (let row = 1; row <= 16; row++) {
    for (let col = 1; col <= 80; col++) {
      if (renderer.hitVoice(col, row)) hitCount += 1
    }
  }
  assert.ok(hitCount >= 'recorded'.length)
  renderer.close()
})
