import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../sdk/src/index.ts'

export interface JobSummary {
  readonly id: string
  readonly command: string
  readonly status: 'running' | 'done' | 'failed' | 'stopped'
  readonly startedAt: number
  readonly exitCode: number | null
  readonly pid?: number
  readonly workspace?: string
  readonly detached?: boolean
}

export class JobError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'JobError'
  }
}

export interface CreateJobsOptions {
  readonly stateDir?: string
  readonly retention?: number | 'unlimited'
  readonly isPidAlive?: (pid: number) => boolean
  readonly killPid?: (pid: number) => void
  readonly now?: () => number
}

interface StoredJob extends JobSummary {
  readonly stdoutFile: string
  readonly stderrFile: string
}

interface RuntimeJob {
  id: string
  command: string
  status: 'running' | 'done' | 'failed' | 'stopped'
  startedAt: number
  exitCode: number | null
  pid?: number
  workspace: string
  detached: boolean
  stdoutFile: string
  stderrFile: string
  child: ReturnType<typeof spawn> | null
}

const DEFAULT_RETENTION = 50
const MAX_LOG_LINES = 400

function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    // 进程不存在或无权限探测均视为已不在运行
    return false
  }
}

function defaultKillPid(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 0) return
  try {
    if (process.platform === 'win32') {
      const result = spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], {
        stdio: 'ignore',
        timeout: 5000,
      })
      if (result.status !== 0) process.kill(pid)
    } else {
      process.kill(-pid, 'SIGTERM')
    }
  } catch {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // 进程可能已经自然退出
    }
  }
}

export function parseRetention(raw: string | number | null | undefined): number | 'unlimited' {
  if (raw === 'unlimited') return 'unlimited'
  if (typeof raw === 'number') {
    return raw <= 0 || !Number.isFinite(raw) ? 'unlimited' : Math.floor(raw)
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase()
    if (trimmed === 'unlimited' || trimmed === 'none' || trimmed === '0' || trimmed === 'off') {
      return 'unlimited'
    }
    const parsed = Number.parseInt(trimmed, 10)
    if (Number.isInteger(parsed) && parsed > 0) return parsed
  }
  return DEFAULT_RETENTION
}

function tailLines(file: string): string {
  try {
    const content = fs.readFileSync(file, 'utf8')
    const lines = content.split(/\r?\n/)
    return lines.slice(-MAX_LOG_LINES).join('\n')
  } catch {
    // 日志文件尚未生成或已被清理
    return ''
  }
}

function safeUnlink(file: string): void {
  try {
    if (fs.existsSync(file)) fs.unlinkSync(file)
  } catch {
    // 忽略清理已消失日志文件时的竞态
  }
}

export function createJobs(
  workspace: string,
  onChange?: () => void,
  options: CreateJobsOptions = {},
) {
  const jobs = new Map<string, RuntimeJob>()
  const completions = new Map<string, Promise<JobSummary>>()
  const stateDir = path.resolve(
    options.stateDir ?? process.env['XATION_JOBS_DIR'] ?? path.join(xationHome(), 'jobs'),
  )
  const indexFile = path.join(stateDir, 'jobs.json')
  const isPidAlive = options.isPidAlive ?? defaultIsPidAlive
  const killPid = options.killPid ?? defaultKillPid
  const now = options.now ?? (() => Date.now())
  let retention: number | 'unlimited' = parseRetention(options.retention)
  let next = 1
  let root = path.resolve(workspace)

  function ensureDir(): void {
    fs.mkdirSync(stateDir, { recursive: true })
  }

  function summary(job: RuntimeJob): JobSummary {
    return {
      id: job.id,
      command: job.command,
      status: job.status,
      startedAt: job.startedAt,
      exitCode: job.exitCode,
      ...(job.pid === undefined ? {} : { pid: job.pid }),
      workspace: job.workspace,
      detached: job.detached,
    }
  }

  function persist(): void {
    ensureDir()
    const list: StoredJob[] = [...jobs.values()].map((job) => ({
      ...summary(job),
      stdoutFile: job.stdoutFile,
      stderrFile: job.stderrFile,
    }))
    const temp = `${indexFile}.tmp-${process.pid}-${now()}`
    fs.writeFileSync(temp, `${JSON.stringify({ version: 1, next, jobs: list }, null, 2)}\n`, 'utf8')
    fs.renameSync(temp, indexFile)
  }

  function prune(): void {
    if (retention === 'unlimited') return
    const finished = [...jobs.values()]
      .filter((job) => job.status !== 'running')
      .sort((a, b) => a.startedAt - b.startedAt)
    const excess = finished.length - retention
    if (excess <= 0) return
    for (const old of finished.slice(0, excess)) {
      jobs.delete(old.id)
      safeUnlink(old.stdoutFile)
      safeUnlink(old.stderrFile)
    }
  }

  function loadPersisted(): void {
    if (!fs.existsSync(indexFile)) return
    try {
      const parsed = JSON.parse(fs.readFileSync(indexFile, 'utf8')) as {
        next?: unknown
        jobs?: unknown
      }
      if (typeof parsed.next === 'number' && Number.isInteger(parsed.next) && parsed.next > next) {
        next = parsed.next
      }
      if (!Array.isArray(parsed.jobs)) return
      let changed = false
      for (const raw of parsed.jobs) {
        if (raw === null || typeof raw !== 'object') continue
        const entry = raw as Partial<StoredJob>
        if (typeof entry.id !== 'string' || typeof entry.command !== 'string') continue
        const pid = typeof entry.pid === 'number' ? entry.pid : undefined
        let status = entry.status ?? 'stopped'
        if (status === 'running') {
          if (pid === undefined || !isPidAlive(pid)) {
            status = 'stopped'
            changed = true
          }
        }
        jobs.set(entry.id, {
          id: entry.id,
          command: entry.command,
          status,
          startedAt: typeof entry.startedAt === 'number' ? entry.startedAt : now(),
          exitCode: typeof entry.exitCode === 'number' ? entry.exitCode : null,
          ...(pid === undefined ? {} : { pid }),
          workspace: typeof entry.workspace === 'string' ? entry.workspace : root,
          detached: entry.detached === true,
          stdoutFile:
            typeof entry.stdoutFile === 'string'
              ? entry.stdoutFile
              : path.join(stateDir, `${entry.id}.out.log`),
          stderrFile:
            typeof entry.stderrFile === 'string'
              ? entry.stderrFile
              : path.join(stateDir, `${entry.id}.err.log`),
          child: null,
        })
      }
      if (changed) persist()
    } catch {
      // 索引损坏时按空列表启动，不阻塞宿主
    }
  }

  loadPersisted()

  function stopJob(job: RuntimeJob): boolean {
    if (job.status !== 'running') return false
    if (job.child !== null) {
      if (job.pid !== undefined) killPid(job.pid)
      else job.child.kill()
    } else if (job.pid !== undefined) {
      killPid(job.pid)
    }
    job.status = 'stopped'
    persist()
    onChange?.()
    return true
  }

  return {
    start(command: string, startOptions: { readonly detached?: boolean } = {}): JobSummary {
      if (command.trim().length === 0) {
        throw new JobError('后台任务需要命令')
      }

      ensureDir()
      const id = `j-${next}`
      next += 1
      const detached = startOptions.detached !== false
      const stdoutFile = path.join(stateDir, `${id}.out.log`)
      const stderrFile = path.join(stateDir, `${id}.err.log`)
      const outFd = fs.openSync(stdoutFile, 'a')
      const errFd = fs.openSync(stderrFile, 'a')

      const child = spawn(command, {
        shell: true,
        cwd: root,
        detached: detached && process.platform !== 'win32',
        stdio: ['ignore', outFd, errFd],
      })
      fs.closeSync(outFd)
      fs.closeSync(errFd)

      const job: RuntimeJob = {
        id,
        command,
        status: 'running',
        startedAt: now(),
        exitCode: null,
        ...(child.pid === undefined ? {} : { pid: child.pid }),
        workspace: root,
        detached,
        stdoutFile,
        stderrFile,
        child,
      }

      const completion = new Promise<JobSummary>((resolve) => {
        child.on('close', (code) => {
          if (job.status !== 'stopped') job.status = code === 0 ? 'done' : 'failed'
          job.exitCode = code
          job.child = null
          prune()
          persist()
          onChange?.()
          resolve(summary(job))
        })
      })
      completions.set(id, completion)

      if (detached) child.unref()

      jobs.set(id, job)
      persist()
      onChange?.()
      return summary(job)
    },

    list(): JobSummary[] {
      let changed = false
      for (const job of jobs.values()) {
        if (job.status === 'running' && job.child === null && job.pid !== undefined) {
          if (!isPidAlive(job.pid)) {
            job.status = 'stopped'
            changed = true
          }
        }
      }
      if (changed) {
        prune()
        persist()
      }
      return [...jobs.values()].map((job) => summary(job))
    },

    wait(id: string): Promise<JobSummary> {
      const completion = completions.get(id)
      if (completion === undefined) {
        throw new JobError(`没有可等待的后台任务句柄：${id}`)
      }
      jobs.get(id)?.child?.ref()
      return completion
    },

    logs(id: string): { stdout: string; stderr: string } {
      const job = jobs.get(id)
      if (job === undefined) {
        throw new JobError(`没有这个后台任务：${id}`)
      }
      return {
        stdout: tailLines(job.stdoutFile),
        stderr: tailLines(job.stderrFile),
      }
    },

    stop(id: string): boolean {
      const job = jobs.get(id)
      if (job === undefined) {
        throw new JobError(`没有这个后台任务：${id}`)
      }
      return stopJob(job)
    },

    stopAll(): { readonly stopped: number } {
      let stopped = 0
      for (const job of jobs.values()) {
        if (stopJob(job)) stopped += 1
      }
      return { stopped }
    },

    setRetention(nextRetention: string | number | null | undefined): { readonly retention: number | 'unlimited' } {
      retention = parseRetention(nextRetention)
      prune()
      persist()
      return { retention }
    },

    setWorkspace(nextRoot: string) {
      root = path.resolve(nextRoot)
      onChange?.()
      return { workspace: root }
    },

    currentWorkspace() {
      return root
    },
  }
}
