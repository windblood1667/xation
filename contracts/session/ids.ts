const VALID = /^[a-zA-Z0-9._-]+$/

export function assertValidId(id: string): void {
  if (!VALID.test(id)) {
    throw new Error(`会话 id 不合法：${id}。下一步：只用字母、数字、点、下划线、连字符`)
  }
}
