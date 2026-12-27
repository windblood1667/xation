import fs from 'node:fs'
import path from 'node:path'

const MAX_SYMLINK_DEPTH = 20

function isInside(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(root + path.sep)
}

function assertNoSymlinkEscape(root: string, target: string, label: string): void {
  const seen = new Set<string>()
  let current = target

  for (let depth = 0; depth < MAX_SYMLINK_DEPTH; depth += 1) {
    if (!isInside(root, current)) {
      throw new Error(`路径越界：${label}。下一步：只访问工作目录内的文件`)
    }
    if (seen.has(current)) {
      throw new Error(`路径存在循环符号链接：${label}。下一步：改用目录内的真实路径`)
    }
    seen.add(current)

    const relative = path.relative(root, current)
    if (relative.length === 0) return

    const segments = relative.split(path.sep)
    let cursor = root
    let redirected = false

    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index]
      if (segment === undefined || segment.length === 0) continue
      cursor = path.join(cursor, segment)

      let stats: fs.Stats
      try {
        stats = fs.lstatSync(cursor)
      } catch {
        // 该路径段尚不存在，后续所有父段都已在工作目录内验证过。
        return
      }

      if (!stats.isSymbolicLink()) continue

      const linkTarget = path.resolve(path.dirname(cursor), fs.readlinkSync(cursor))
      const rest = segments.slice(index + 1)
      current = rest.length === 0 ? linkTarget : path.join(linkTarget, ...rest)
      if (!isInside(root, current)) {
        throw new Error(`路径经过符号链接跑到了工作目录外：${label}。下一步：改用目录内的真实路径`)
      }
      redirected = true
      break
    }

    if (!redirected) {
      const real = fs.realpathSync(current)
      if (!isInside(root, real)) {
        throw new Error(`路径经过符号链接跑到了工作目录外：${label}。下一步：改用目录内的真实路径`)
      }
      return
    }
  }

  throw new Error(`路径符号链接层级过深：${label}。下一步：改用目录内的真实路径`)
}

export function insideWorkspace(workspace: string, target: string): string {
  const root = fs.realpathSync(workspace)
  const absolute = path.resolve(root, target)

  if (!isInside(root, absolute)) {
    throw new Error(`路径越界：${target}。下一步：只访问工作目录内的文件`)
  }

  assertNoSymlinkEscape(root, absolute, target)
  return absolute
}
