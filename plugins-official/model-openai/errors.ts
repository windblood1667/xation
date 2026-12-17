export class ModelError extends Error {
  readonly code: string

  constructor(code: string, text: string, options?: ErrorOptions) {
    super(text, options)
    this.name = new.target.name
    this.code = code
  }
}

export class ModelNotConfiguredError extends ModelError {
  constructor(missing: readonly string[]) {
    super(
      'MODEL_NOT_CONFIGURED',
      `未配置模型：缺少 ${missing.join('、')}。下一步：设置这些环境变量后重试。`,
    )
  }
}

export class ModelRequestError extends ModelError {
  constructor(text: string, options?: ErrorOptions) {
    super('MODEL_REQUEST_FAILED', text, options)
  }
}

export class ProtocolUnsupportedError extends ModelError {
  readonly protocol: string

  constructor(protocol: string, status: number, body: string) {
    super(
      'MODEL_PROTOCOL_UNSUPPORTED',
      `请求失败（${status}）：${extractError(body)}。下一步：将模型协议设为 Responses 后重试，或换一个支持 Chat Completions 的模型。`,
    )
    this.protocol = protocol
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function extractError(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } }
    const detail = parsed.error?.message
    if (typeof detail === 'string' && detail.length > 0) return detail
  } catch {
    // 响应体不是 JSON；用原文兜底
  }
  return body.slice(0, 300) || '没有响应内容'
}

export function describeError(error: unknown): string {
  return error instanceof Error ? String(error) : '未知原因'
}
