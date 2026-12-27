export type RegistryLanguage = 'en' | 'zh-CN'

export function parseRegistryLanguage(value: unknown): RegistryLanguage {
  return value === 'zh-CN' ? 'zh-CN' : 'en'
}

const EN = {
  probe: 'Reply with exactly ok',
  timeout: (ms: number) =>
    `Connection timed out after ${ms} ms; check network, endpoint, and API key, then retry`,
  failed: 'Connection failed; check network, endpoint, and API key, then retry',
  modelPinned: 'Connection is pinned by environment variables; unset them to switch models',
  modelNotConfigured: 'No active model provider configured yet; run /connect first',
  modelSessionNone: 'No session-only model override is active',
  modelSessionCleared: 'Cleared session-only model override',
  modelSessionStatus: (label: string) => `Session model override: ${label}`,
  modelSessionSet: (label: string) => `Switched model for this session only: ${label}`,
  modelSessionAmbiguous: (choices: string) => `Multiple models match: ${choices}`,
  modelSessionInvalid: (query: string) => `Cannot build model profile for ${query}`,
  currentModel: (label: string) => `Current model: ${label}`,
  modelRollbackFailed: (error: string, failures: string) =>
    `Model switch failed (${error}), rollback also failed: ${failures}`,
  providerConflict: 'A provider with the same name and endpoint already exists',
}

const ZH_CN: typeof EN = {
  probe: '只回复 ok 两个字符',
  timeout: (ms) => `连接超时（${ms} 毫秒）；下一步检查网络、地址或密钥后重试`,
  failed: '连接失败；下一步检查网络、地址或密钥后重试',
  modelPinned: '连接已被环境变量固定；取消环境变量后再切换模型',
  modelNotConfigured: '尚未配置模型提供商；先执行 /connect',
  modelSessionNone: '当前没有会话级模型覆盖',
  modelSessionCleared: '已清除本次会话的模型覆盖',
  modelSessionStatus: (label) => `本次会话模型覆盖：${label}`,
  modelSessionSet: (label) => `仅本次会话切换模型为：${label}`,
  modelSessionAmbiguous: (choices) => `匹配到多个模型：${choices}`,
  modelSessionInvalid: (query) => `无法为 ${query} 创建模型配置`,
  currentModel: (label) => `当前模型：${label}`,
  modelRollbackFailed: (error, failures) => `切换模型失败（${error}），且回滚失败：${failures}`,
  providerConflict: '已存在同名且同地址的提供商',
}

export function registryCopy(language: RegistryLanguage): typeof EN {
  return language === 'zh-CN' ? ZH_CN : EN
}
