import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { resolve } from 'node:path'

const ENTRY = resolve(import.meta.dirname, '../../apps/cli/src/main.ts')

test('真实进程里 Ctrl-C 只中断这一轮，并干净退出', async () => {
  const server = createServer((request, response) => {
    request.resume()
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '你' } }] })}\n\n`)
    // 故意不结束：等待客户端中断
  })

  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', () => ready()))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0

  const child = spawn(process.execPath, [ENTRY], {
    env: {
      ...process.env,
      PLUGAGENT_BASE_URL: `http://127.0.0.1:${port}/v1`,
      PLUGAGENT_API_KEY: 'test-key',
      PLUGAGENT_MODEL: 'test-model',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  })

  let stdout = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk
    if (stdout.includes('你')) child.kill('SIGINT')
  })

  child.stdin.write('你好\n')

  let timer: NodeJS.Timeout | undefined
  const code = await Promise.race([
    new Promise<number>((done) => child.on('exit', (value) => done(value ?? -1))),
    new Promise<number>((done) => {
      timer = setTimeout(() => {
        child.kill('SIGKILL')
        done(-2)
      }, 8000)
    }),
  ])
  clearTimeout(timer)

  server.closeAllConnections()
  server.close()

  assert.equal(code, 0)
  assert.match(stdout, /已中断/)
})
