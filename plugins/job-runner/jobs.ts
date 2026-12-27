import { spawn } from 'node:child_process'
import path from 'node:path'

export interface JobSummary {
  readonly id: string
  readonly command: string
  readonly status: 'running' | 'done' | 'failed' | 'stopped'
  readonly startedAt: number
  readonly exitCode: number | null
}

interface Job {
  readonly id: string
  readonly command: string
  status: 'running' | 'done' | 'failed' | 'stopped'
  readonly startedAt: number
  exitCode: number | null
  readonly child: ReturnType<typeof spawn>
  readonly stdout: string[]
  readonly stderr: string[]
}

const MAX_LINES = 400

function append(target: string[], chunk: string): void {
  for (const line of chunk.split('\n')) {
    target.push(line)
  }
  if (target.length > MAX_LINES) target.splice(0, target.length - MAX_LINES)
}

export function createJobs(workspace: string, onChange?: () => void) {
  const jobs = new Map<string, Job>()
  const completions = new Map<string, Promise<JobSummary>>()
  let next = 1
  let root = path.resolve(workspace)

  function summary(job: Job): JobSummary {
    return {
      id: job.id,
      command: job.command,
      status: job.status,
      startedAt: job.startedAt,
      exitCode: job.exitCode,
    }
  }

  return {
    start(command: string): JobSummary {
      if (command.trim().length === 0) {
        throw new Error('后台任务需要命令。下一步：写成 /job start <命令>')
      }

      const id = `j-${next}`
      next += 1
      const child = spawn(command, { shell: true, cwd: root })
      const job: Job = {
        id,
        command,
        status: 'running',
        startedAt: Date.now(),
        exitCode: null,
        child,
        stdout: [],
        stderr: [],
      }

      child.stdout?.setEncoding('utf8')
      child.stderr?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => append(job.stdout, chunk))
      child.stderr?.on('data', (chunk: string) => append(job.stderr, chunk))

      const completion = new Promise<JobSummary>((resolve) => {
        child.on('close', (code) => {
          if (job.status !== 'stopped') job.status = code === 0 ? 'done' : 'failed'
          job.exitCode = code
          onChange?.()
          resolve(summary(job))
        })
      })
      completions.set(id, completion)

      jobs.set(id, job)
      onChange?.()
      return summary(job)
    },

    list(): JobSummary[] {
      return [...jobs.values()].map((job) => summary(job))
    },

    wait(id: string): Promise<JobSummary> {
      const completion = completions.get(id)
      if (completion === undefined) {
        throw new Error(`没有这个后台任务：${id}。下一步：用 /job list 查看`)
      }
      return completion
    },

    logs(id: string): { stdout: string; stderr: string } {
      const job = jobs.get(id)
      if (job === undefined) {
        throw new Error(`没有这个后台任务：${id}。下一步：用 /job list 查看`)
      }
      return { stdout: job.stdout.join('\n'), stderr: job.stderr.join('\n') }
    },

    stop(id: string): boolean {
      const job = jobs.get(id)
      if (job === undefined) {
        throw new Error(`没有这个后台任务：${id}。下一步：用 /job list 查看`)
      }
      if (job.status !== 'running') return false
      job.child.kill()
      job.status = 'stopped'
      onChange?.()
      return true
    },

    setWorkspace(next: string) {
      root = path.resolve(next)
      onChange?.()
      return { workspace: root }
    },

    currentWorkspace() {
      return root
    },
  }
}
