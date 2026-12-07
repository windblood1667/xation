import fs from 'node:fs'

const target = process.argv[2] ?? 'plugins/channel-terminal/index.ts'
const source = fs.readFileSync(target, 'utf8')

let failures = 0

for (const word of ['manual', 'acceptEdits', 'plan', 'auto']) {
  if (new RegExp(`\\b${word}\\b`).test(source)) {
    failures += 1
    console.error(`✗ 终端插件里出现模式名 ${word}`)
    console.error('  修复建议：模式判断属于策略插件，终端只负责展示与转发')
  }
}

if (!/policy\.call\(/.test(source)) {
  failures += 1
  console.error('✗ 终端插件没有调用策略插件')
  console.error('  修复建议：通过 policy 能力询问许可，不要在本地判断')
}

if (failures === 0) {
  console.log('✓ 策略归属检查通过：终端不拥有模式逻辑')
} else {
  console.error(`策略归属检查失败：${failures} 处`)
  process.exitCode = 1
}
