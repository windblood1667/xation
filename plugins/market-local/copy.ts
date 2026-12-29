export type MarketLanguage = 'en' | 'zh-CN'

export function parseMarketLanguage(value: unknown): MarketLanguage {
  return value === 'zh-CN' ? 'zh-CN' : 'en'
}

const EN = {
  notPluginDirectory: (directory: string) =>
    `Not a plugin directory: ${directory} (missing manifest.json); point to a directory containing manifest.json`,
  manifestInvalidJson: (error: string) =>
    `manifest.json is not valid JSON: ${error}; fix manifest.json`,
  installTrust:
    'Installing a plugin requires explicit trust; add --trust and confirm the source is trusted',
  invalidManifest: 'Plugin manifest needs a valid name/main; fix manifest.json',
  alreadyExists: (name: string) =>
    `Plugin already exists: ${name}; run /market remove ${name} --trust first`,
  localMissing: (source: string) =>
    `Local plugin directory does not exist: ${source}; check the path`,
  invalidGit: (url: string) =>
    `Unsupported git URL: ${url}; use an https:// or git@ URL`,
  gitCloneFailed: (detail: string) =>
    `git clone failed: ${detail}; check network and URL`,
  noOutput: 'no output',
  removeTrust: 'Removing a plugin requires explicit trust; add --trust',
  invalidName: (name: string) =>
    `Invalid plugin name: ${name}; use the name from its manifest`,
}

const ZH_CN: typeof EN = {
  notPluginDirectory: (directory) =>
    `不是插件目录：${directory}（缺少 manifest.json）`,
  manifestInvalidJson: (error) =>
    `manifest.json 不是合法 JSON：${error}`,
  installTrust: '安装插件需要显式信任',
  invalidManifest: '插件清单缺少合法的 name/main',
  alreadyExists: (name) =>
    `插件已存在：${name}`,
  localMissing: (source) => `本地插件目录不存在：${source}`,
  invalidGit: (url) =>
    `不支持的 git 地址：${url}`,
  gitCloneFailed: (detail) => `git clone 失败：${detail}`,
  noOutput: '没有输出',
  removeTrust: '删除插件需要显式信任',
  invalidName: (name) => `插件名不合法：${name}`,
}

export function marketCopy(language: MarketLanguage): typeof EN {
  return language === 'zh-CN' ? ZH_CN : EN
}
