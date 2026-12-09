import fs from 'node:fs'
import path from 'node:path'

import { assertValidId } from '../../contracts/session/ids.ts'
import type { SessionRecord } from '../../contracts/session/types.ts'
import type { SessionTreeData, SessionTreeStore, TreeNode } from './types.ts'

const CAPABILITY = 'session-tree'
const CAPABILITY_VERSION = '1.0.0'
const METHODS = ['append', 'load', 'latest', 'list', 'tree', 'checkout', 'appendAt', 'remove', 'describe'] as const

export interface SessionTreeOptions {
  readonly now?: () => number
}

export function createSessionStore(
  directory: string,
  options: SessionTreeOptions = {},
): SessionTreeStore {
  const dir = path.resolve(directory)
  const now = (): number => options.now?.() ?? Date.now()

  function fileOf(sessionId: string): string {
    assertValidId(sessionId)
    return path.join(dir, `${sessionId}.json`)
  }

  function isRecord(value: unknown): value is SessionRecord {
    if (value === null || typeof value !== 'object') return false
    const record = value as Record<string, unknown>
    return (
      typeof record['role'] === 'string' &&
      typeof record['content'] === 'string' &&
      typeof record['at'] === 'number' &&
      Number.isFinite(record['at'])
    )
  }

  function parseSession(text: string, sessionId: string): SessionTreeData | null {
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      // 解析失败按损坏处理，交给上层决定回退备份还是拒绝写入
      return null
    }

    if (raw === null || typeof raw !== 'object') return null
    const data = raw as Record<string, unknown>
    if (data['version'] !== 1 || data['id'] !== sessionId) return null
    if (typeof data['updatedAt'] !== 'number' || !Number.isFinite(data['updatedAt'])) return null

    const leaf = data['leaf']
    if (leaf !== null && typeof leaf !== 'string') return null

    const rawNodes = data['nodes']
    if (!Array.isArray(rawNodes)) return null

    const nodes: TreeNode[] = []
    for (const entry of rawNodes) {
      if (entry === null || typeof entry !== 'object') return null
      const node = entry as Record<string, unknown>
      const id = node['id']
      const parentId = node['parentId']
      const appendedAt = node['appendedAt']
      const record = node['record']

      if (typeof id !== 'string' || id.length === 0) return null
      if (parentId !== null && typeof parentId !== 'string') return null
      if (typeof appendedAt !== 'number' || !Number.isFinite(appendedAt)) return null
      if (!isRecord(record)) return null

      nodes.push({ id, parentId, record, appendedAt })
    }

    return { id: sessionId, leaf, updatedAt: data['updatedAt'], nodes }
  }

  function read(sessionId: string): SessionTreeData | null {
    const target = fileOf(sessionId)
    if (!fs.existsSync(target)) return null

    const main = parseSession(fs.readFileSync(target, 'utf8'), sessionId)
    if (main !== null) return main

    const backup = `${target}.bak`
    if (fs.existsSync(backup)) {
      const restored = parseSession(fs.readFileSync(backup, 'utf8'), sessionId)
      if (restored !== null) return restored
    }

    throw new Error(
      `会话文件损坏：${target}。下一步：备份后删除该文件，或从同目录的 .bak 恢复`,
    )
  }

  function readForIndex(sessionId: string): SessionTreeData | null {
    try {
      return read(sessionId)
    } catch {
      // 列表扫描跳过损坏会话；具体会话由 load / append 给出可读错误
      return null
    }
  }

  function write(data: SessionTreeData): void {
    fs.mkdirSync(dir, { recursive: true })
    const target = path.join(dir, `${data.id}.json`)
    const temporary = `${target}.tmp-${process.pid}-${now()}`

    fs.writeFileSync(temporary, `${JSON.stringify({ version: 1, ...data }, null, 2)}\n`, 'utf8')
    if (fs.existsSync(target)) {
      const existing = parseSession(fs.readFileSync(target, 'utf8'), data.id)
      if (existing !== null) fs.copyFileSync(target, `${target}.bak`)
    }
    fs.renameSync(temporary, target)
  }

  function normalizeRecord(record: SessionRecord): SessionRecord {
    if (record === null || typeof record !== 'object') {
      throw new Error('会话记录形状不对。下一步：至少提供 role、content、at 三个字段')
    }
    if (typeof record.role !== 'string' || typeof record.content !== 'string') {
      throw new Error('会话记录缺少 role 或 content。下一步：至少提供 role、content、at 三个字段')
    }
    return {
      ...record,
      at: typeof record.at === 'number' && Number.isFinite(record.at) ? record.at : now(),
    }
  }

  function makeNode(
    data: SessionTreeData,
    parentId: string | null,
    record: SessionRecord,
  ): TreeNode {
    const used = new Set(data.nodes.map((node) => node.id))
    let index = data.nodes.length + 1
    while (used.has(`n${index}`)) index += 1
    return { id: `n${index}`, parentId, record, appendedAt: now() }
  }

  function pathRecords(data: SessionTreeData): readonly SessionRecord[] {
    if (data.leaf === null) {
      if (data.nodes.length > 0) {
        throw new Error(`会话 ${data.id} 没有当前叶子。下一步：备份后检查该会话文件`)
      }
      return []
    }

    const byId = new Map(data.nodes.map((node) => [node.id, node] as const))
    const records: SessionRecord[] = []
    const seen = new Set<string>()
    let current: string | null = data.leaf

    while (current !== null) {
      if (seen.has(current)) {
        throw new Error(`会话 ${data.id} 的节点链有环。下一步：备份后检查该会话文件`)
      }
      seen.add(current)
      const node = byId.get(current)
      if (node === undefined) {
        throw new Error(`会话 ${data.id} 的叶子节点不存在。下一步：备份后检查该会话文件`)
      }
      records.push(node.record)
      current = node.parentId
    }

    return records.reverse()
  }

  function readOrCreate(sessionId: string): SessionTreeData {
    return read(sessionId) ?? { id: sessionId, leaf: null, updatedAt: 0, nodes: [] }
  }

  return {
    append({ sessionId, record }) {
      const existing = readOrCreate(sessionId)
      const node = makeNode(existing, existing.leaf, normalizeRecord(record))
      const next: SessionTreeData = {
        ...existing,
        leaf: node.id,
        updatedAt: now(),
        nodes: [...existing.nodes, node],
      }
      write(next)
      return { seq: next.nodes.length - 1 }
    },

    load({ sessionId }) {
      const data = read(sessionId)
      if (data === null) return null
      return { id: data.id, records: pathRecords(data) }
    },

    latest() {
      if (!fs.existsSync(dir)) return null

      let best: { id: string; updatedAt: number } | null = null
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.json')) continue
        const sessionId = name.slice(0, -'.json'.length)
        const data = readForIndex(sessionId)
        if (data === null) continue
        if (best === null || data.updatedAt > best.updatedAt) {
          best = { id: data.id, updatedAt: data.updatedAt }
        }
      }

      return best === null ? null : { id: best.id }
    },

    list() {
      if (!fs.existsSync(dir)) return []
      return fs
        .readdirSync(dir)
        .filter((name) => name.endsWith('.json'))
        .map((name) => ({ id: name.slice(0, -'.json'.length) }))
        .sort((a, b) => a.id.localeCompare(b.id))
    },

    tree({ sessionId }) {
      return read(sessionId)
    },

    checkout({ sessionId, nodeId }) {
      const data = read(sessionId)
      if (data === null) {
        throw new Error(`会话不存在：${sessionId}。下一步：先追加一条记录`)
      }
      if (!data.nodes.some((node) => node.id === nodeId)) {
        throw new Error(`节点不存在：${nodeId}。下一步：先调用 tree 拿到有效节点 id`)
      }
      write({ ...data, leaf: nodeId })
      return { leaf: nodeId }
    },

    appendAt({ sessionId, parentId, record }) {
      const existing = read(sessionId)
      if (existing === null) {
        throw new Error(`会话不存在：${sessionId}。下一步：先追加一条记录`)
      }
      if (parentId !== null && !existing.nodes.some((node) => node.id === parentId)) {
        throw new Error(`父节点不存在：${parentId}。下一步：先调用 tree 拿到有效节点 id`)
      }

      const node = makeNode(existing, parentId, normalizeRecord(record))
      const next: SessionTreeData = {
        ...existing,
        leaf: node.id,
        updatedAt: now(),
        nodes: [...existing.nodes, node],
      }
      write(next)
      return { id: node.id, seq: next.nodes.length - 1 }
    },

    remove({ sessionId }) {
      const target = fileOf(sessionId)
      const existed = fs.existsSync(target)
      fs.rmSync(target, { force: true })
      fs.rmSync(`${target}.bak`, { force: true })
      return { removed: existed }
    },

    describe() {
      return { capability: CAPABILITY, version: CAPABILITY_VERSION, methods: METHODS }
    },
  }
}
