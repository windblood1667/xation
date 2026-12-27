import type { TuiLanguage } from '../../tui/src/index.ts'

export type WorkflowPersist = (
  name: string,
  content: string,
  language: TuiLanguage,
  updatedAt: number,
) => Promise<void>

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function createWorkflowName(now = new Date()): string {
  const date = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`
  const time = `${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`
  return `plan-${date}-${time}`
}

export class WorkflowSession {
  private capturing = false
  private current: string | null = null

  get capture(): boolean {
    return this.capturing
  }

  get name(): string | null {
    return this.current
  }

  begin(): void {
    this.capturing = true
    this.current = null
  }

  ensureName(): string | null {
    if (!this.capturing) return this.current
    this.current ??= createWorkflowName()
    return this.current
  }

  async complete(
    answer: string,
    language: TuiLanguage,
    persist: WorkflowPersist,
  ): Promise<string | null> {
    if (!this.capturing || answer.trim().length === 0) return null
    const name = this.current ?? createWorkflowName()
    await persist(name, answer, language, Date.now())
    this.current = name
    this.capturing = false
    return name
  }

  activate(name: string): void {
    this.current = name
    this.capturing = false
  }

  stop(): void {
    this.capturing = false
  }
}
