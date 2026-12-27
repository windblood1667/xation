export type ToolVisibility = 'all' | 'read' | 'none'

export type ModeSource = 'builtin' | 'user' | 'project'

export interface ModeProfile {
  readonly name: string
  readonly label: string
  readonly description: string
  readonly systemPrompt: string
  readonly tools: ToolVisibility
  readonly policy: string
  readonly memory: boolean
  readonly isPlan: boolean
  readonly source: ModeSource
}

export interface ModeSummary {
  readonly name: string
  readonly label: string
  readonly description: string
  readonly source: ModeSource
  readonly tools: ToolVisibility
  readonly policy: string
  readonly memory: boolean
  readonly isPlan: boolean
}

export interface ModeSetResult {
  readonly mode: ModeProfile
  readonly warnings: readonly string[]
}

export interface ModeListResult {
  readonly modes: readonly ModeSummary[]
  readonly current: string
  readonly warnings: readonly string[]
}
