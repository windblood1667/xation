import fs from 'node:fs'
import path from 'node:path'

import type {
  SessionRecord,
  SessionUsage,
  SessionWorked,
} from './contracts/session/types.ts'
import type {
  Backend,
  BackendInfo,
  BackendSession,
  ConversionResult,
  Router,
} from './types.ts'

interface IndexEntry {
  readonly storage: string
  readonly updatedAt: number
  readonly title?: string
}

interface IndexData {
  readonly version: 1
  readonly sessions: Record<string, IndexEntry>
}

export interface RouterOptions {
  readonly indexFile: string
  readonly backends: readonly Backend[]
  readonly defaultStorage?: string
  readonly now?: () => number
  readonly random?: () => string
}

export function createRouter(options: RouterOptions): Router {
  const indexFile = path.resolve(options.indexFile)
  const byName = new Map(options.backends.map((backend) => [backend.name, backend] as const))
  const now = (): number => options.now?.() ?? Date.now()
  const random = (): string => options.random?.() ?? Math.random().toString(16).slice(2, 8)

  function available(): string[] {
    return [...byName.keys()]
  }

  function defaultName(): string {
    if (options.defaultStorage !== undefined && byName.has(options.defaultStorage)) {
      return options.defaultStorage
    }
    if (byName.has('jsonl')) return 'jsonl'
    return available()[0] ?? ''
  }

  function defaultStorage(): string {
    const configured = options.defaultStorage?.trim() ?? ''
    if (configured.length > 0 && !byName.has(configured)) {
      const names = available().join('、')
      throw new Error(
        `配置的默认存储后端 ${configured} 未安装。可用：${names.length > 0 ? names : '无'}`,
      )
    }
    const name = defaultName()
    if (name.length === 0) {
      throw new Error('没有安装会话存储插件')
    }
    return name
  }

  function backendOf(name: string): Backend {
    const found = byName.get(name)
    if (found === undefined) {
      const names = available().join('、')
      throw new Error(
        `没有安装存储后端 ${name}。可用：${names.length > 0 ? names : '无'}`,
      )
    }
    return found
  }

  function lastAt(records: readonly SessionRecord[]): number {
    let latest = 0
    for (const record of records) {
      if (record.at > latest) latest = record.at
    }
    return latest
  }

  function parseIndex(text: string): IndexData | null {
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      // 解析失败按损坏处理，交给上层决定回退备份还是拒绝写入
      return null
    }
    if (raw === null || typeof raw !== 'object') return null
    const data = raw as Record<string, unknown>
    if (data['version'] !== 1) return null
    const rawSessions = data['sessions']
    if (rawSessions === null || typeof rawSessions !== 'object') return null

    const sessions: Record<string, IndexEntry> = {}
    for (const [id, value] of Object.entries(rawSessions as Record<string, unknown>)) {
      if (value === null || typeof value !== 'object') return null
      const entry = value as Record<string, unknown>
      if (typeof entry['storage'] !== 'string') return null
      if (typeof entry['updatedAt'] !== 'number' || !Number.isFinite(entry['updatedAt'])) return null
      const title = typeof entry['title'] === 'string' && entry['title'].trim().length > 0
        ? entry['title'].trim()
        : undefined
      sessions[id] = {
        storage: entry['storage'],
        updatedAt: entry['updatedAt'],
        ...(title === undefined ? {} : { title }),
      }
    }
    return { version: 1, sessions }
  }

  function readIndex(): IndexData {
    if (!fs.existsSync(indexFile)) return { version: 1, sessions: {} }

    const main = parseIndex(fs.readFileSync(indexFile, 'utf8'))
    if (main !== null) return main

    const backup = `${indexFile}.bak`
    if (fs.existsSync(backup)) {
      const restored = parseIndex(fs.readFileSync(backup, 'utf8'))
      if (restored !== null) return restored
    }

    throw new Error(`会话索引损坏：${indexFile}`)
  }

  function writeIndex(data: IndexData): void {
    fs.mkdirSync(path.dirname(indexFile), { recursive: true })
    const temporary = `${indexFile}.tmp-${process.pid}-${now()}`
    fs.writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    if (fs.existsSync(indexFile)) {
      const existing = parseIndex(fs.readFileSync(indexFile, 'utf8'))
      if (existing !== null) fs.copyFileSync(indexFile, `${indexFile}.bak`)
    }
    fs.renameSync(temporary, indexFile)
  }

  function setEntry(
    index: IndexData,
    sessionId: string,
    storage: string,
    updatedAt: number,
    title?: string | null,
  ): void {
    const existing = index.sessions[sessionId]?.title
    const nextTitle = title === undefined ? existing : (title === null || title.length === 0 ? undefined : title)
    index.sessions[sessionId] = {
      storage,
      updatedAt,
      ...(nextTitle === undefined ? {} : { title: nextTitle }),
    }
  }

  async function findStorage(sessionId: string): Promise<string | null> {
    const index = readIndex()
    const entry = index.sessions[sessionId]
    if (entry !== undefined) {
      if (!byName.has(entry.storage)) {
        throw new Error(
          `会话 ${sessionId} 使用的存储 ${entry.storage} 未安装`,
        )
      }
      return entry.storage
    }

    for (const name of available()) {
      const data = await backendOf(name).load({ sessionId })
      if (data === null) continue
      setEntry(index, sessionId, name, lastAt(data.records))
      writeIndex(index)
      return name
    }

    return null
  }

  async function refresh(): Promise<{ index: IndexData; changed: boolean }> {
    const index = readIndex()
    let changed = false
    const present = new Map<string, Set<string>>()

    for (const name of available()) {
      const refs = await backendOf(name).list()
      const ids = new Set(refs.map((ref) => ref.id))
      present.set(name, ids)

      for (const ref of refs) {
        if (index.sessions[ref.id] !== undefined) continue
        const data = await backendOf(name).load({ sessionId: ref.id })
        if (data === null) continue
        setEntry(index, ref.id, name, lastAt(data.records))
        changed = true
      }
    }

    for (const [id, entry] of Object.entries(index.sessions)) {
      const ids = present.get(entry.storage)
      if (ids !== undefined && !ids.has(id)) {
        delete index.sessions[id]
        changed = true
      }
    }

    return { index, changed }
  }

  function sameRecords(left: readonly SessionRecord[], right: readonly SessionRecord[]): boolean {
    if (left.length !== right.length) return false
    return left.every((record, index) => {
      const other = right[index]
      return (
        other !== undefined &&
        record.role === other.role &&
        record.content === other.content &&
        record.at === other.at &&
        record.toolName === other.toolName &&
        record.toolCallId === other.toolCallId &&
        sameUsage(record.usage, other.usage) &&
        sameWorked(record.worked, other.worked)
      )
    })
  }

  function sameUsage(left: SessionUsage | undefined, right: SessionUsage | undefined): boolean {
    if (left === undefined || right === undefined) return left === right
    return (
      left.inputTokens === right.inputTokens &&
      left.outputTokens === right.outputTokens &&
      left.contextWindow === right.contextWindow
    )
  }

  function sameWorked(left: SessionWorked | undefined, right: SessionWorked | undefined): boolean {
    if (left === undefined || right === undefined) return left === right
    return left.durationMs === right.durationMs && left.tokens === right.tokens
  }

  async function convert(input: { sessionId: string; storage: string }): Promise<ConversionResult> {
    const from = await findStorage(input.sessionId)
    if (from === null) {
      throw new Error(`会话不存在：${input.sessionId}`)
    }

    const target = backendOf(input.storage)
    const source = await backendOf(from).load({ sessionId: input.sessionId })
    if (source === null) {
      throw new Error(`会话读取失败：${input.sessionId}`)
    }

    if (from === input.storage) {
      return {
        sessionId: input.sessionId,
        from,
        to: input.storage,
        records: source.records.length,
        converted: false,
      }
    }

    await target.remove({ sessionId: input.sessionId })
    try {
      for (const record of source.records) {
        await target.append({ sessionId: input.sessionId, record })
      }
      const written = await target.load({ sessionId: input.sessionId })
      if (!sameRecords(source.records, written?.records ?? [])) {
        throw new Error(
          `转换校验失败：${input.sessionId}`,
        )
      }
    } catch (error) {
      try {
        await target.remove({ sessionId: input.sessionId })
      } catch {
        // 清理失败不覆盖原始错误；源会话仍在，可以重试
      }
      throw error
    }

    await backendOf(from).remove({ sessionId: input.sessionId })

    const index = readIndex()
    setEntry(index, input.sessionId, input.storage, now())
    writeIndex(index)

    return {
      sessionId: input.sessionId,
      from,
      to: input.storage,
      records: source.records.length,
      converted: true,
    }
  }

  return {
    async append({ sessionId, record }) {
      const storage = (await findStorage(sessionId)) ?? defaultStorage()
      const result = await backendOf(storage).append({ sessionId, record })

      const index = readIndex()
      setEntry(index, sessionId, storage, now())
      writeIndex(index)

      return { seq: result.seq, storage }
    },

    async load({ sessionId }) {
      const storage = await findStorage(sessionId)
      if (storage === null) return null
      return backendOf(storage).load({ sessionId }) as Promise<BackendSession | null>
    },

    async latest() {
      const { index, changed } = await refresh()
      if (changed) writeIndex(index)

      let best: { id: string; updatedAt: number } | null = null
      for (const [id, entry] of Object.entries(index.sessions)) {
        if (best === null || entry.updatedAt > best.updatedAt) {
          best = { id, updatedAt: entry.updatedAt }
        }
      }
      return best === null ? null : { id: best.id }
    },

    async list() {
      const { index, changed } = await refresh()
      if (changed) writeIndex(index)
      return Object.entries(index.sessions)
        .sort((left, right) => right[1].updatedAt - left[1].updatedAt)
        .map(([id, entry]) => ({
          id,
          storage: entry.storage,
          ...(entry.title === undefined ? {} : { title: entry.title }),
        }))
    },

    async create(input) {
      const storage = input.storage ?? defaultStorage()
      backendOf(storage)

      const id = `s-${now()}-${random()}`
      const index = readIndex()
      setEntry(index, id, storage, now())
      writeIndex(index)

      return { id, storage }
    },

    backends(): BackendInfo {
      return { available: available(), default: defaultName() }
    },

    async storageOf({ sessionId }) {
      return { storage: await findStorage(sessionId) }
    },

    convert,

    async rename({ sessionId, title }) {
      const storage = await findStorage(sessionId)
      if (storage === null) {
        throw new Error(`找不到会话：${sessionId}`)
      }
      const cleaned = title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80)
      const index = readIndex()
      const current = index.sessions[sessionId]
      setEntry(
        index,
        sessionId,
        storage,
        current?.updatedAt ?? now(),
        cleaned.length > 0 ? cleaned : null,
      )
      writeIndex(index)
      return { id: sessionId, title: cleaned.length > 0 ? cleaned : null }
    },

    async search({ query }) {
      const needle = query.trim().toLowerCase()
      if (needle.length === 0) return []
      const { index, changed } = await refresh()
      if (changed) writeIndex(index)
      const hits: {
        readonly id: string
        readonly storage: string
        readonly title?: string
        readonly snippet: string
        readonly matches: number
      }[] = []
      const entries = Object.entries(index.sessions).sort((left, right) => right[1].updatedAt - left[1].updatedAt)
      for (const [id, entry] of entries) {
        const backend = byName.get(entry.storage)
        if (backend === undefined) continue
        let matches = 0
        let snippet = ''
        if (id.toLowerCase().includes(needle)) matches += 1
        if (entry.title !== undefined && entry.title.toLowerCase().includes(needle)) {
          matches += 1
          snippet = entry.title
        }
        const loaded = await backend.load({ sessionId: id })
        if (loaded !== null) {
          for (const record of loaded.records) {
            const text = record.content
            const lower = text.toLowerCase()
            const pos = lower.indexOf(needle)
            if (pos >= 0) {
              matches += 1
              if (snippet.length === 0) {
                const start = Math.max(0, pos - 20)
                const end = Math.min(text.length, pos + needle.length + 40)
                snippet = text.slice(start, end).replace(/\s+/g, ' ').trim()
              }
            }
          }
        }
        if (matches > 0) {
          hits.push({
            id,
            storage: entry.storage,
            ...(entry.title === undefined ? {} : { title: entry.title }),
            snippet: snippet || id,
            matches,
          })
        }
      }
      return hits
    },

    async tree({ sessionId }) {
      const storage = await findStorage(sessionId)
      if (storage === null) return null
      const backend = backendOf(storage)
      if (backend.tree === undefined) {
        throw new Error(`存储后端 ${storage} 不支持树形分支导航`)
      }
      return backend.tree({ sessionId })
    },

    async checkout({ sessionId, nodeId }) {
      const storage = await findStorage(sessionId)
      if (storage === null) {
        throw new Error(`找不到会话：${sessionId}`)
      }
      const backend = backendOf(storage)
      if (backend.checkout === undefined) {
        throw new Error(`存储后端 ${storage} 不支持树形分支切换`)
      }
      const result = await backend.checkout({ sessionId, nodeId })
      const index = readIndex()
      setEntry(index, sessionId, storage, now())
      writeIndex(index)
      return result
    },

    async remove({ sessionId }) {
      const storage = await findStorage(sessionId)
      if (storage === null) return { removed: false }

      const result = await backendOf(storage).remove({ sessionId })
      const index = readIndex()
      delete index.sessions[sessionId]
      writeIndex(index)
      return result
    },

    describe() {
      return {
        capability: 'session',
        version: '1.0.0',
        methods: [
          'append',
          'load',
          'latest',
          'list',
          'create',
          'backends',
          'storageOf',
          'convert',
          'rename',
          'search',
          'tree',
          'checkout',
          'remove',
          'describe',
        ],
        backends: available(),
        default: defaultName(),
      }
    },
  }
}
