import os from 'node:os'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'
import type { McpConfigFile } from './mcp.ts'

export const DEFAULT_MCP_FILES_LABEL = `${xationHome()}/mcp.json, mcp.json, .xation/mcp.json`

function expandHome(value: string): string {
  if (value === '~') return os.homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return path.join(os.homedir(), value.slice(2))
  }
  return value
}

export function defaultMcpFiles(): readonly string[] {
  return [path.join(xationHome(), 'mcp.json'), 'mcp.json', '.xation/mcp.json']
}

export function resolveConfigFiles(input: {
  readonly workspace: string
  readonly value: string
}): McpConfigFile[] {
  const explicit = process.env['XATION_MCP_FILE'] ?? ''
  if (explicit.length > 0) {
    return [{ path: path.resolve(expandHome(explicit)), project: false }]
  }

  const raw = (process.env['XATION_MCP_FILES'] ?? input.value).trim()
  const list =
    raw.length === 0
      ? defaultMcpFiles()
      : raw
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item.length > 0)

  const workspace = path.resolve(input.workspace)
  const globalFile = path.resolve(xationHome(), 'mcp.json')
  const seen = new Set<string>()
  const files: McpConfigFile[] = []

  for (const item of list) {
    const absolute = path.resolve(workspace, expandHome(item))
    if (seen.has(absolute)) continue
    seen.add(absolute)
    const project =
      absolute !== globalFile &&
      (absolute === workspace || absolute.startsWith(workspace + path.sep))
    files.push({ path: absolute, project })
  }

  return files
}
