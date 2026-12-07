import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable, Writable } from 'node:stream'

import { createTerminalChannel } from '../src/index.ts'

function outputSink(): { stream: Writable; text: () => string } {
  const chunks: string[] = []
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk))
      callback()
    },
  })

  return { stream, text: () => chunks.join('') }
}

test('逐段写入原样输出，不额外加字符', () => {
  const sink = outputSink()
  const channel = createTerminalChannel({ input: Readable.from([]), output: sink.stream })

  channel.write('你')
  channel.write('好')

  assert.equal(sink.text(), '你好')
})

test('输入结束时读到 null', async () => {
  const channel = createTerminalChannel({
    input: Readable.from([]),
    output: outputSink().stream,
  })

  assert.equal(await channel.readLine('> '), null)
  await channel.deactivate()
})

test('读到一整行时去掉换行符', async () => {
  const channel = createTerminalChannel({
    input: Readable.from(['你好\n']),
    output: outputSink().stream,
  })

  assert.equal(await channel.readLine('> '), '你好')
  await channel.deactivate()
})

test('非终端输出被标记为非交互', () => {
  const sink = outputSink()
  const channel = createTerminalChannel({ input: Readable.from([]), output: sink.stream })

  assert.equal(channel.interactive, false)
})

test('一轮结束时只补一个换行', () => {
  const sink = outputSink()
  const channel = createTerminalChannel({ input: Readable.from([]), output: sink.stream })

  channel.write('好')
  channel.endTurn()

  assert.equal(sink.text(), '好\n')
})
