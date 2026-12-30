import { serve } from '../../sdk/src/index.ts'
import { createTurn } from './loop.ts'
import type { TurnPayload } from './loop.ts'

let loop: ReturnType<typeof createTurn> | undefined

await serve({
  name: 'loop-basic',
  version: '0.0.1',
  provides: { 'chat-loop': '1.0.0' },
  optionalRequires: {
    mode: '^1.0.0',
  },
  requires: {
    'chat-model': '^1.0.0',
    tool: '^1.0.0',
    policy: '^1.0.0',
    session: '^1.0.0',
    events: '^1.0.0',
  },
  methods: {
    turn: (payload, context) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      return loop.turn(payload as TurnPayload, context)
    },
    sessionInfo: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      return loop.info()
    },
    sessions: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      return loop.sessions()
    },
    resume: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      return loop.resume(payload as { sessionId?: string; latest?: boolean })
    },
    answer: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      return loop.answer(payload as { id: string; value: string })
    },
    steer: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      const input = (payload ?? {}) as { text?: unknown }
      return loop.steer({ text: typeof input.text === 'string' ? input.text : '' })
    },
    clear: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      const input = (payload ?? {}) as { storage?: unknown }
      return loop.clear(
        typeof input.storage === 'string' ? { storage: input.storage } : {},
      )
    },
    compact: (_payload, context) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      return loop.compact(context.signal)
    },
    history: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      return loop.history()
    },
    recap: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      return loop.recap()
    },
    rewind: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      const input = payload as { index?: unknown; summarize?: unknown }
      return loop.rewind(Number(input.index ?? -1), input.summarize === true)
    },
    sessionBackends: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      return loop.sessionBackends()
    },
    convertSession: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      const input = payload as { sessionId?: unknown; storage?: unknown }
      return loop.convertSession({
        sessionId: String(input.sessionId ?? ''),
        storage: String(input.storage ?? ''),
      })
    },
    renameSession: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      const input = (payload ?? {}) as { sessionId?: unknown; title?: unknown }
      return loop.renameSession({
        ...(typeof input.sessionId === 'string' ? { sessionId: input.sessionId } : {}),
        title: String(input.title ?? ''),
      })
    },
    searchSessions: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      const input = (payload ?? {}) as { query?: unknown }
      return loop.searchSessions({ query: String(input.query ?? '') })
    },
    sessionTree: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      const input = (payload ?? {}) as { sessionId?: unknown }
      return loop.sessionTree(typeof input.sessionId === 'string' ? { sessionId: input.sessionId } : {})
    },
    checkoutSession: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      const input = (payload ?? {}) as { sessionId?: unknown; nodeId?: unknown }
      return loop.checkoutSession({
        ...(typeof input.sessionId === 'string' ? { sessionId: input.sessionId } : {}),
        nodeId: String(input.nodeId ?? ''),
      })
    },
    sessionStorage: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      return loop.sessionStorage()
    },
    sessionExists: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      return loop.sessionExists()
    },
    sessionStatus: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      return loop.sessionStatus()
    },
    skills: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      return loop.skills()
    },
    hooks: () => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      return loop.hooks()
    },
    setSkillEnabled: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      const input = (payload ?? {}) as { name?: unknown; enabled?: unknown }
      return loop.setSkillEnabled(input)
    },
    setHookEnabled: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      const input = (payload ?? {}) as { id?: unknown; enabled?: unknown }
      return loop.setHookEnabled(input)
    },
    setWorkspace: (payload) => {
      if (loop === undefined) throw new Error('对话循环还没装配完成')
      const input = (payload ?? {}) as { path?: unknown }
      return loop.setWorkspace({ path: String(input.path ?? '') })
    },
  },
  onReady(runtime) {
    loop = createTurn(
      runtime.client('chat-model'),
      runtime.client('tool'),
      runtime.client('policy'),
      runtime.client('session'),
      runtime.client('events'),
      runtime.has('mode') ? runtime.client('mode') : undefined,
    )
  },
})
