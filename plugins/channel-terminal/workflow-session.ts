import type { TuiLanguage } from '../../tui/src/index.ts'
import { createPlanName, savePlan, savePlanState } from './plans.ts'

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
    this.current ??= createPlanName()
    return this.current
  }

  complete(answer: string, language: TuiLanguage): string | null {
    if (!this.capturing || answer.trim().length === 0) return null
    const name = this.current ?? createPlanName()
    savePlan(name, answer, undefined, language)
    savePlanState({
      name,
      status: 'draft',
      updatedAt: Date.now(),
    })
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
