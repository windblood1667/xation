export type AutocompactMode = 'percent' | 'tokens' | 'off'

export interface AutocompactSettings {
  readonly mode?: string | undefined
  readonly percent?: string | undefined
  readonly tokens?: string | undefined
}

export function compactionLinePercent(
  settings: AutocompactSettings | null,
  contextWindow: number,
): number | null {
  if (settings !== null && settings.mode === 'off') return null
  if (settings !== null && settings.mode === 'tokens') {
    const rawTokens = Number(settings.tokens ?? '')
    const tokens =
      Number.isFinite(rawTokens) && rawTokens > 0 ? Math.floor(rawTokens) : 100_000
    return contextWindow > 0 ? (tokens / contextWindow) * 100 : null
  }
  const rawPercent = Number(settings?.percent ?? '')
  return Number.isFinite(rawPercent) && rawPercent > 0 && rawPercent < 100
    ? Math.floor(rawPercent)
    : 80
}

export interface ContextReportInput {
  readonly pct: number | null
  readonly window: number
  readonly sessionInput: number
  readonly sessionOutput: number
  readonly estimates: Readonly<Record<string, number>>
  readonly autocompact: {
    readonly mode: AutocompactMode
    readonly percent: number
    readonly tokens: number
  }
}

export interface ContextReport {
  readonly occupancy: readonly string[]
  readonly details: readonly string[]
}

export function buildContextReport(input: ContextReportInput): ContextReport {
  const estimate = (key: string): number => input.estimates[key] ?? 0
  const total =
    estimate('user') +
    estimate('assistant') +
    estimate('thinking') +
    estimate('tool') +
    estimate('system')
  const used =
    input.pct !== null && input.window > 0
      ? Math.round((input.window * input.pct) / 100)
      : null
  const remaining = used === null ? null : Math.max(0, input.window - used)

  const occupancy: string[] = []
  if (input.pct !== null && input.window > 0) {
    occupancy.push(`上下文占用：${input.pct}%（窗口 ${input.window} tok）`)
    occupancy.push(`已用：${used ?? 0} tok · 剩余：${remaining ?? 0} tok`)
  } else if (input.window > 0) {
    occupancy.push('上下文占用：未知（模型没有报告真实用量）')
    occupancy.push(`窗口：${input.window} tok · 已用：未知`)
  } else {
    occupancy.push('上下文占用：未知（模型没有报告窗口）')
  }

  if (input.autocompact.mode === 'off') {
    occupancy.push('自动压缩：关闭')
  } else if (input.autocompact.mode === 'tokens') {
    occupancy.push(`自动压缩：${input.autocompact.tokens} tok`)
  } else if (input.window > 0) {
    occupancy.push(
      `自动压缩：${input.autocompact.percent}%（约 ${Math.floor((input.window * input.autocompact.percent) / 100)} tok）`,
    )
  } else {
    occupancy.push(`自动压缩：${input.autocompact.percent}%（窗口未知，不生效）`)
  }

  const details: string[] = []
  details.push(
    input.pct === null
      ? `按消息估算（真实用量缺失）：合计 ${total} tok`
      : `按消息估算：合计 ${total} tok`,
  )
  details.push(
    `  用户 ${estimate('user')} · 助手 ${estimate('assistant')} · 思考 ${estimate('thinking')}`,
  )
  details.push(`  工具 ${estimate('tool')} · 系统 ${estimate('system')}`)
  details.push(
    `会话累计：输入 ${input.sessionInput} tok · 输出 ${input.sessionOutput} tok`,
  )

  return { occupancy, details }
}
