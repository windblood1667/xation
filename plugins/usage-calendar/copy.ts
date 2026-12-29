export type UsageLanguage = 'en' | 'zh-CN'

const EN = {
  invalidLanguage: 'Unknown language; using English',
  fileNotObject: (file: string) =>
    `Usage file is not an object: ${file}. Next step: back it up, then delete or fix it`,
  readFailed: (error: string, file: string) =>
    `Failed to read usage: ${error}. Next step: check that ${file} is valid JSON`,
  missingDate: 'No date was provided. Next step: choose a day from the calendar first',
  recordWarning: (error: string) => `Record warning: ${error}`,
  calendarTitle: (month: string) => `Usage calendar ${month}`,
  calendarHint: '←→↑↓ Day · Enter Details · [ ] Month · Esc Close',
  weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  summary: (input: number, output: number, tools: number) =>
    `This month · Input ${input} tok · Output ${output} tok · Tools ${tools}`,
  cacheSummary: (read: number, write: number, hitPct: number) =>
    `Cache ${hitPct}% hit (read ${read} · write ${write} tok)`,
  detailTitle: (date: string) => `Usage details ${date}`,
  noRecords: '(No records for this day)',
  detailHint: 'Esc or click here to return to the calendar',
  total: 'Total',
  pair: (label: string, input: number, output: number) =>
    `${label}: input ${input} tok · output ${output} tok`,
  sessionsNone: 'Sessions: no records',
  sessions: (count: number, entries: string) => `Sessions (${count}): ${entries}`,
  pairEntry: (id: string, input: number, output: number) => `${id} (${input}/${output})`,
  modelsNone: 'Models: no records',
  models: (entries: string) => `Models: ${entries}`,
  toolsNone: 'Tool calls: no records',
  tools: (total: number, entries: string) => `Tool calls (${total}): ${entries}`,
  toolEntry: (name: string, count: number) => `${name} ${count}`,
  listSeparator: ', ',
}

const ZH_CN: typeof EN = {
  invalidLanguage: '未知语言，已使用英文',
  fileNotObject: (file) => `用量文件不是对象：${file}。下一步：备份后删除或修正该文件`,
  readFailed: (error, file) => `读取用量失败：${error}。下一步：检查 ${file} 是否是合法 JSON`,
  missingDate: '没有指定日期。下一步：先从日历里选一天',
  recordWarning: (error) => `记录警告：${error}`,
  calendarTitle: (month) => `用量日历 ${month}`,
  calendarHint: '←→↑↓ 选日 · Enter 明细 · [ ] 换月 · Esc 关闭',
  weekdays: ['一', '二', '三', '四', '五', '六', '日'],
  summary: (input, output, tools) =>
    `本月 · 输入 ${input} tok · 输出 ${output} tok · 工具 ${tools} 次`,
  cacheSummary: (read, write, hitPct) =>
    `缓存命中 ${hitPct}%（读 ${read} · 写 ${write} tok）`,
  detailTitle: (date) => `用量明细 ${date}`,
  noRecords: '（这一天没有记录）',
  detailHint: 'Esc 或点击这里返回日历',
  total: '合计',
  pair: (label, input, output) => `${label}：输入 ${input} tok · 输出 ${output} tok`,
  sessionsNone: '会话：没有记录',
  sessions: (count, entries) => `会话 ${count} 个：${entries}`,
  pairEntry: (id, input, output) => `${id}（${input}/${output}）`,
  modelsNone: '模型：没有记录',
  models: (entries) => `模型：${entries}`,
  toolsNone: '工具调用：没有记录',
  tools: (total, entries) => `工具调用 ${total} 次：${entries}`,
  toolEntry: (name, count) => `${name} ${count}`,
  listSeparator: '、',
}

export type UsageCopy = typeof EN & { readonly language: UsageLanguage }

export function usageCopy(language: UsageLanguage): UsageCopy {
  return { language, ...(language === 'en' ? EN : ZH_CN) }
}

export function parseUsageLanguage(value: unknown): UsageLanguage | null {
  return value === 'en' || value === 'zh-CN' ? value : null
}
