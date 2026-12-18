import { appendFileSync, readFileSync, watch } from 'node:fs'

// 先监听再读，避免漏掉服务启动与监听器注册之间的写入。
const file = process.argv[2]
appendFileSync(file, '')
const watcher = watch(file, check)
const timeout = setTimeout(() => finish(''), 10_000)
let finished = false

function finish(port) {
  if (finished) return
  finished = true
  clearTimeout(timeout)
  watcher.close()
  if (/^\d+$/.test(port) && Number(port) > 0 && Number(port) <= 65535) {
    process.stdout.write(port)
  } else {
    console.error(`离线假服务未报告有效端口：${file}。下一步：检查启动日志及本地监听权限。`)
    process.exitCode = 1
  }
}

function check() {
  const first = /^([^\n]*)\n/.exec(readFileSync(file, 'utf8'))
  if (first) finish(first[1].trim())
}

check()
