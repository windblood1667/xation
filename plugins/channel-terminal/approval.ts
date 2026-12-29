import type { TuiLanguage } from '../../tui/src/index.ts'
import { terminalCopy } from './copy.ts'
import type { TerminalCopy } from './copy.ts'

export interface ApprovalRequest {
  readonly id: string
  readonly tool: string
  readonly kind: string
  readonly args: unknown
  readonly reason: string
}

export interface ApprovalPrompt {
  readonly question: string
  readonly options: readonly string[]
  readonly values: readonly string[]
}

function sanitize(text: string, keepNewlines: boolean): string {
  const pattern = keepNewlines
    ? /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g
    : /[\u0000-\u001f\u007f-\u009f]/g
  return text.replace(pattern, ' ')
}

function displayArgs(args: unknown, copy: TerminalCopy): string {
  try {
    return sanitize(JSON.stringify(args, null, 2) ?? 'null', true)
  } catch {
    // 参数只用于界面展示；循环引用等异常不能阻止审批流程
    return copy.approval.argsUnavailable
  }
}

function extractArgReason(args: unknown): string | null {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return null
  const raw = (args as Record<string, unknown>)['reason']
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function approvalPrompt(
  request: ApprovalRequest,
  language: TuiLanguage = 'en',
): ApprovalPrompt {
  const copy = terminalCopy(language)
  const args = displayArgs(request.args, copy)
  const argLines = args.split('\n')
  const lineLimited =
    argLines.length > 12 ? `${argLines.slice(0, 12).join('\n')}\n…` : args
  const clipped =
    lineLimited.length > 1600 ? `${lineLimited.slice(0, 1600)}\n…` : lineLimited
  const argReason = extractArgReason(request.args)
  const reason = sanitize(argReason ?? request.reason, false)
  const title = copy.approval.question(request.tool, request.kind)
  const reasonLabel = copy.approval.reason
  const argsLabel = copy.approval.args
  const separator = copy.approval.separator

  return {
    question: `${title}\n${reasonLabel}${separator}${reason}\n${argsLabel}${separator}\n${clipped}\n${copy.approval.feedbackHint}`,
    options: [
      copy.approval.allowOnce,
      request.kind === 'execute'
        ? copy.approval.allowCallSession
        : copy.approval.allowToolSession,
      copy.approval.deny,
    ],
    values: ['allow', 'allow-session', 'deny'],
  }
}
