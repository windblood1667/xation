import fs from 'node:fs'
import path from 'node:path'

export function insideWorkspace(workspace: string, target: string): string {
  const absolute = path.resolve(workspace, target)

  if (absolute !== workspace && !absolute.startsWith(workspace + path.sep)) {
    throw new Error(`路径越界：${target}。下一步：只访问工作目录内的文件`)
  }

  let probe = absolute
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe)
    if (parent === probe) break
    probe = parent
  }

  const real = fs.realpathSync(probe)
  if (real !== workspace && !real.startsWith(workspace + path.sep)) {
    throw new Error(`路径经过符号链接跑到了工作目录外：${target}。下一步：改用目录内的真实路径`)
  }

  return absolute
}
