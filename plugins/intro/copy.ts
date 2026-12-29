export type IntroLanguage = 'en' | 'zh-CN'

const EN = {
  custom: 'Custom',
  apiAddress: 'API endpoint',
  apiKey: 'API key',
  model: 'Model',
  missing: (label: string, key: string) =>
    `Missing ${label}`,
  notReady: 'Setup is not ready yet',
}

const ZH_CN: typeof EN = {
  custom: '自定义',
  apiAddress: 'API 地址',
  apiKey: 'API 密钥',
  model: '模型名',
  missing: (label, key) => `缺少 ${label}`,
  notReady: '引导还没装配完成',
}

export type IntroCopy = typeof EN & { readonly language: IntroLanguage }

export function introCopy(language: IntroLanguage): IntroCopy {
  return { language, ...(language === 'en' ? EN : ZH_CN) }
}

export function parseIntroLanguage(value: unknown): IntroLanguage {
  return value === 'zh-CN' ? 'zh-CN' : 'en'
}
