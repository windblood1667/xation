import type { Client } from '../../sdk/src/index.ts'

export interface HeadlessRequest {
  readonly type?: string
  readonly text?: string
  readonly images?: unknown
  readonly language?: string
}

export interface CommandResultPayload {
  readonly type: 'command_result'
  readonly command: string
  readonly handled: boolean
  readonly output: string
  readonly ok: boolean
}

export async function runHeadlessCommand(
  commands: Client | undefined,
  request: HeadlessRequest,
): Promise<CommandResultPayload | { readonly type: 'error'; readonly reason: string }> {
  const command = typeof request.text === 'string' ? request.text.trim() : ''
  if (command.length === 0) {
    return { type: 'error', reason: '命令不能为空；使用 {"type":"command","text":"/..."}' }
  }
  if (commands === undefined) {
    return { type: 'error', reason: '未安装 commands 插件；安装 command-hub 后可执行命令' }
  }
  try {
    const result = (await commands.call('execute', {
      text: command,
      ...(request.language === 'zh-CN' || request.language === 'en'
        ? { language: request.language }
        : {}),
    })) as { readonly handled?: unknown; readonly output?: unknown }
    return {
      type: 'command_result',
      command,
      handled: result.handled === true,
      output: typeof result.output === 'string' ? result.output : '',
      ok: true,
    }
  } catch (error) {
    return {
      type: 'command_result',
      command,
      handled: true,
      output: error instanceof Error ? error.message : String(error),
      ok: false,
    }
  }
}
