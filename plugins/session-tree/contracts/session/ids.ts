const VALID = /^[a-zA-Z0-9._-]+$/

export function assertValidId(id: string): void {
  if (!VALID.test(id)) {
    throw new Error(`会话 id 不合法：${id}`)
  }
}
