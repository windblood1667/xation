import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { xationHome } from '../../sdk/src/index.ts'
import type { TuiLanguage } from '../../tui/src/index.ts'
import { terminalCopy } from './copy.ts'
import { UserFacingError } from './message.ts'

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

function readManifest(directory: string, language: TuiLanguage): ManifestShape {
  const copy = terminalCopy(language)
  const file = path.join(directory, 'manifest.json')
  if (!fs.existsSync(file)) {
    throw new UserFacingError(copy.marketplace.notPluginDirectory(directory))
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as ManifestShape
  } catch (error) {
    throw new UserFacingError(
      copy.marketplace.manifestInvalidJson(
        error instanceof Error ? error.message : String(error),
      ),
    )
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
  language: TuiLanguage,
): InstallResult {
  const copy = terminalCopy(language)
  if (!requestedTrust) {
    throw new UserFacingError(copy.marketplace.installTrust)
  }

  const manifest = readManifest(source, language)
  const name = typeof manifest.name === 'string' ? manifest.name : ''
  if (!NAME.test(name) || typeof manifest.main !== 'string' || manifest.main.length === 0) {
    throw new UserFacingError(copy.marketplace.invalidManifest)
  }

  const target = path.join(root, name)
  if (fs.existsSync(target)) {
    throw new UserFacingError(copy.marketplace.alreadyExists(name))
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
  language: TuiLanguage = 'en',
): InstallResult {
  const copy = terminalCopy(language)
  const absolute = path.resolve(source)
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isDirectory()) {
    throw new UserFacingError(copy.marketplace.localMissing(source))
  }
  return copyPlugin(absolute, requestedTrust, root, trust, language)
}

export function installGit(
  url: string,
  requestedTrust: boolean,
  root: string = pluginsRoot(),
  trust: string = trustFile(),
  language: TuiLanguage = 'en',
): InstallResult {
  const copy = terminalCopy(language)
  if (!/^(https?:\/\/|git@|ssh:\/\/)/.test(url)) {
    throw new UserFacingError(copy.marketplace.invalidGit(url))
  }
  if (!requestedTrust) {
    throw new UserFacingError(copy.marketplace.installTrust)
  }

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-plugin-'))
  const checkout = path.join(temp, 'repo')
  try {
    const result = spawnSync('git', ['clone', '--depth', '1', url, checkout], {
      encoding: 'utf8',
      timeout: 120_000,
    })
    if (result.status !== 0) {
      throw new UserFacingError(
        copy.marketplace.gitCloneFailed(
          (result.stderr || result.stdout || '').trim() || copy.marketplace.noOutput,
        ),
      )
    }
    return copyPlugin(checkout, requestedTrust, root, trust, language)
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
      const manifest = readManifest(path.join(root, entry.name), 'en')
      if (typeof manifest.name === 'string' && typeof manifest.version === 'string') {
        plugins.push({ name: manifest.name, version: manifest.version })
      }
    } catch {
      // 不是插件目录就跳过
    }
  }
  return plugins.sort((left, right) => left.name.localeCompare(right.name))
}

export function removePlugin(
  name: string,
  requestedTrust: boolean,
  root: string = pluginsRoot(),
  language: TuiLanguage = 'en',
): boolean {
  const copy = terminalCopy(language)
  if (!requestedTrust) {
    throw new UserFacingError(copy.marketplace.removeTrust)
  }
  if (!NAME.test(name)) throw new UserFacingError(copy.marketplace.invalidName(name))
  const target = path.join(root, name)
  if (!fs.existsSync(target)) return false
  fs.rmSync(target, { recursive: true, force: true })
  return true
}
