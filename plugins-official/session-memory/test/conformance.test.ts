import { runSessionConformance } from '../../../contracts/session/testkit.ts'
import { createSessionStore } from '../session.ts'

runSessionConformance('内存会话', () => createSessionStore())
