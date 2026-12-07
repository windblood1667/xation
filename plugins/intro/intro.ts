export interface Field {
  readonly key: string
  readonly label: string
  readonly example: string
  readonly secret?: boolean
}

export interface SettingsClient {
  call(method: string, payload?: unknown): Promise<unknown>
}

const FIELDS: readonly Field[] = [
  {
    key: 'model.baseUrl',
    label: 'API 地址',
    example: 'https://api.deepseek.com/v1 或 https://api.anthropic.com/v1',
  },
  { key: 'model.apiKey', label: 'API 密钥', example: 'sk-...', secret: true },
  { key: 'model.model', label: '模型名', example: 'deepseek-chat / claude-sonnet-4-5' },
]

export function createIntro(settings: SettingsClient) {
  async function stored(): Promise<Record<string, string>> {
    return (await settings.call('all', {})) as Record<string, string>
  }

  async function needsSetup(): Promise<boolean> {
    const values = await stored()
    return FIELDS.some((field) => (values[field.key] ?? '').trim().length === 0)
  }

  return {
    fields: () => FIELDS.map((field) => ({ ...field })),

    needsSetup,

    async submit(values: Record<string, unknown>): Promise<{ saved: boolean }> {
      for (const field of FIELDS) {
        const value = String(values[field.key] ?? '').trim()
        if (value.length === 0) {
          throw new Error(`缺少 ${field.label}。下一步：重新填写 ${field.key}`)
        }
      }

      for (const field of FIELDS) {
        await settings.call('set', {
          key: field.key,
          value: String(values[field.key] ?? '').trim(),
        })
      }

      return { saved: true }
    },

    async status(): Promise<{ configured: boolean }> {
      return { configured: !(await needsSetup()) }
    },
  }
}
