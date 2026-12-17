export type PlanCommandKind =
  | 'enter'
  | 'task'
  | 'new'
  | 'list'
  | 'show'
  | 'approve'
  | 'resume'
  | 'stop'
  | 'status'
  | 'done'
  | 'delete'

export const WORKFLOW_COMMAND = '/plan'

export interface PlanCommandRequest {
  readonly kind: PlanCommandKind
  readonly value: string
}

const SIMPLE: Readonly<Record<string, PlanCommandKind>> = {
  list: 'list',
  show: 'show',
  approve: 'approve',
  resume: 'resume',
  stop: 'stop',
  status: 'status',
  done: 'done',
  delete: 'delete',
}

export function parsePlanCommand(rest: string): PlanCommandRequest {
  const trimmed = rest.trim()
  if (trimmed.length === 0) return { kind: 'enter', value: '' }

  const action = trimmed.split(/\s+/)[0] ?? ''
  const remainder = trimmed.slice(action.length).trim()
  if (action === 'new') return { kind: 'new', value: remainder }
  const known = SIMPLE[action]
  if (known !== undefined) return { kind: known, value: remainder }
  return { kind: 'task', value: trimmed }
}
