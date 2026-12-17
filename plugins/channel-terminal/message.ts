export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class UserFacingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UserFacingError'
  }
}
