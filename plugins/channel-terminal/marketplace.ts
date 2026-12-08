import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { xationHome } from '../../sdk/src/index.ts'

const NAME = /^[a-z0-9][a-z0-9._-]*$/

export interface InstalledPlugin {
  readonly name: string
  readonly version: string
}

export interface InstallResult {
  readonly name: string
  readonly path: string
}

export function pluginsRoot(): string {
  return process.env['XATION_PLUGINS_DIR'] ?? fileURLToPath(new URL('..', import.meta.url))
}

export function trustFile(): string {
  return process.env['XATION_PLUGIN_TRUST_FILE'] ?? path.join(xationHome(), 'plugin-trust.json')
}

interface ManifestShape {
  readonly name?: unknown
  readonly version?: unknown
  readonly main?: unknown
}

function readManifest(directory: string): ManifestShape {
  const file = path.join(directory, 'manifest.json')
  if (!fs.existsSync(file)) {
    throw new Error(`不是插件目录：${directory}（缺少 manifest.json）。下一步：指向含 manifest.json 的目录`)
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as ManifestShape
  } catch (error) {
    throw new Error(`manifest.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}。下一步：修正 manifest.json`)
  }
}

function record(source: string, trust: string, name: string): void {
  let data: Record<string, unknown> = {}
  try {
    data = JSON.parse(fs.readFileSync(trust, 'utf8')) as Record<string, unknown>
  } catch {
    // 没有信任文件就从空记录开始
  }
  data[name] = { source, at: Date.now() }
  fs.mkdirSync(path.dirname(trust), { recursive: true })
  fs.writeFileSync(trust, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
}

function copyPlugin(
  source: string,
  requestedTrust: boolean,
  root: string,
  trust: string,
): InstallResult {
  if (!requestedTrust) {
    throw new Error('安装插件需要显式信任。下一步：在命令末尾加 --trust，并确认来源可信')
  }

  const manifest = readManifest(source)
  const name = typeof manifest.name === 'string' ? manifest.name : ''
  if (!NAME.test(name) || typeof manifest.main !== 'string' || manifest.main.length === 0) {
    throw new Error('插件清单缺少合法的 name/main。下一步：修正 manifest.json')
  }

  const target = path.join(root, name)
  if (fs.existsSync(target)) {
    throw new Error(`插件已存在：${name}。下一步：先 /market remove ${name} --trust`)
  }

  fs.mkdirSync(root, { recursive: true })
  fs.cpSync(source, target, { recursive: true })
  record(path.resolve(source), trust, name)
  return { name, path: target }
}

export function installLocal(
  source: string,
  requestedTrust: boolean,
  root: string = pluginsRoot(),
  trust: string = trustFile(),
): InstallResult {
  const absolute = path.resolve(source)
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isDirectory()) {
    throw new Error(`本地插件目录不存在：${source}。下一步：检查路径`)
  }
  return copyPlugin(absolute, requestedTrust, root, trust)
}

export function installGit(
  url: string,
  requestedTrust: boolean,
  root: string = pluginsRoot(),
  trust: string = trustFile(),
): InstallResult {
  if (!/^(https?:\/\/|git@|ssh:\/\/)/.test(url)) {
    throw new Error(`不支持的 git 地址：${url}。下一步：用 https:// 或 git@ 开头的地址`)
  }
  if (!requestedTrust) {
    throw new Error('安装插件需要显式信任。下一步：在命令末尾加 --trust，并确认来源可信')
  }

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-plugin-'))
  const checkout = path.join(temp, 'repo')
  try {
    const result = spawnSync('git', ['clone', '--depth', '1', url, checkout], {
      encoding: 'utf8',
      timeout: 120_000,
    })
    if (result.status !== 0) {
      throw new Error(`git clone 失败：${(result.stderr || result.stdout || '').trim() || '没有输出'}。下一步：检查网络与地址`)
    }
    return copyPlugin(checkout, requestedTrust, root, trust)
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

export function listInstalled(root: string = pluginsRoot()): InstalledPlugin[] {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return []
  }

  const plugins: InstalledPlugin[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const manifest = readManifest(path.join(root, entry.name))
      if (typeof manifest.name === 'string' && typeof manifest.version === 'string') {
        plugins.push({ name: manifest.name, version: manifest.version })
      }
    } catch {
      // 不是插件目录就跳过
    }
  }
  return plugins.sort((left, right) => left.name.localeCompare(right.name))
}

export function removePlugin(name: string, requestedTrust: boolean, root: string = pluginsRoot()): boolean {
  if (!requestedTrust) {
    throw new Error('删除插件需要显式信任。下一步：加 --trust')
  }
  if (!NAME.test(name)) throw new Error(`插件名不合法：${name}。下一步：用清单里的 name`)
  const target = path.join(root, name)
  if (!fs.existsSync(target)) return false
  fs.rmSync(target, { recursive: true, force: true })
  return true
}
