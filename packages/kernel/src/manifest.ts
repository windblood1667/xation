import semver from 'semver'

import { ManifestError } from './errors.ts'
import type { Manifest } from './types.ts'

const NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/

function asRecord(input: unknown, path: string): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ManifestError(path, '必须是对象')
  }
  return input as Record<string, unknown>
}

function readName(raw: Record<string, unknown>): string {
  const name = raw['name']
  if (typeof name !== 'string' || name.length === 0) {
    throw new ManifestError('name', '必须是非空字符串')
  }
  if (!NAME_PATTERN.test(name)) {
    throw new ManifestError('name', '只能由小写字母、数字、点、下划线、连字符组成')
  }
  return name
}

function readVersion(raw: Record<string, unknown>): string {
  const version = raw['version']
  if (typeof version !== 'string' || semver.valid(version) === null) {
    throw new ManifestError('version', '必须是合法的语义化版本，例如 1.0.0')
  }
  return version
}

function readMap(
  raw: Record<string, unknown>,
  field: 'provides' | 'requires',
  isValid: (value: string) => boolean,
  expectation: string,
): Readonly<Record<string, string>> | undefined {
  const value = raw[field]
  if (value === undefined) return undefined

  const record = asRecord(value, field)
  const result: Record<string, string> = {}

  for (const [key, entry] of Object.entries(record)) {
    if (typeof entry !== 'string' || !isValid(entry)) {
      throw new ManifestError(`${field}.${key}`, expectation)
    }
    result[key] = entry
  }

  return result
}

export function parseManifest(input: unknown): Manifest {
  const raw = asRecord(input, '清单')

  const name = readName(raw)
  const version = readVersion(raw)
  const provides = readMap(raw, 'provides', (value) => semver.valid(value) !== null, '必须是合法的语义化版本')
  const requires = readMap(
    raw,
    'requires',
    (value) => semver.validRange(value) !== null,
    '必须是合法的版本范围，例如 ^1.0.0',
  )

  return {
    name,
    version,
    ...(provides === undefined ? {} : { provides }),
    ...(requires === undefined ? {} : { requires }),
  }
}
