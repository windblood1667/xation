import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type Goal = {
  readonly text: string
  readonly rounds: number
  readonly done: boolean
  readonly reason: string
}

function goalPath(home: string, sessionId: string, workspace: string): string {
  const key = createHash('sha256').update(JSON.stringify([workspace, sessionId])).digest('hex')
  return join(home, 'goals', `${key}.json`)
}

function validGoal(value: unknown): value is Goal {
  return typeof value === 'object' && value !== null &&
    'text' in value && typeof value.text === 'string' && value.text.trim().length > 0 &&
    'rounds' in value && typeof value.rounds === 'number' && Number.isSafeInteger(value.rounds) && value.rounds >= 0 &&
    'done' in value && typeof value.done === 'boolean' &&
    'reason' in value && typeof value.reason === 'string'
}

export function loadGoal(home: string, sessionId: string, workspace: string): Goal | null {
  let value: unknown
  try {
    value = JSON.parse(readFileSync(goalPath(home, sessionId, workspace), 'utf8'))
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
    throw new TypeError('Cannot read goal. Check permissions or use /goal clear.', { cause: error })
  }
  if (!validGoal(value)) throw new TypeError('Invalid goal data. Use /goal clear.')
  return value
}

export function saveGoal(home: string, sessionId: string, workspace: string, goal: Goal | null): void {
  const file = goalPath(home, sessionId, workspace)
  if (goal === null) {
    rmSync(file, { force: true })
    return
  }
  mkdirSync(join(home, 'goals'), { recursive: true, mode: 0o700 })
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(temp, JSON.stringify(goal), { flag: 'wx', mode: 0o600 })
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
}

export const DEFAULT_FAILURE_BREAKER = 3

export interface UnattendedApprovalOutcome {
  readonly allow: false
  readonly pauseGoal: boolean
  readonly consecutiveCount: number
  readonly reason: string
}

/**
 * In unattended /goal execution, a risky tool call requiring human approval is
 * denied for that single call without pausing the goal so the model can try an
 * alternative path. Only repeated identical denials/failures trip the breaker.
 */
export function resolveUnattendedApproval(
  toolName: string,
  previousTool: string | null,
  previousCount: number,
  breakerLimit: number = DEFAULT_FAILURE_BREAKER,
): UnattendedApprovalOutcome {
  const consecutiveCount = previousTool === toolName ? previousCount + 1 : 1
  const pauseGoal = consecutiveCount >= breakerLimit
  return {
    allow: false,
    pauseGoal,
    consecutiveCount,
    reason: pauseGoal
      ? `后台无人值守模式连续 ${consecutiveCount} 次拒绝 ${toolName}，已触发熔断并暂停目标`
      : `后台无人值守模式已拒绝此次高危调用（${toolName}），目标继续执行`,
  }
}
