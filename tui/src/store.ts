import { CONTEXT_LIMIT_PERCENT, contextDangerThreshold } from './format.ts'

export type ViewMode = 'inline' | 'fullscreen'
export type ViewRole =
  | 'user'
  | 'assistant'
  | 'thinking'
  | 'tool'
  | 'agent'
  | 'worked'
  | 'interrupted'
  | 'system'

export type ViewTone = 'info' | 'error' | 'success'

export interface ViewMessage {
  readonly id: string
  readonly role: ViewRole
  readonly text: string
  readonly title?: string
  readonly done: boolean
  readonly tone?: ViewTone
  readonly agentStatus?: 'running' | 'done' | 'cancelled' | 'failed'
}

export interface ViewStatus {
  readonly mode: string
  readonly model: string
  readonly elapsedMs: number
  readonly tokens: number
}

export interface ViewAsk {
  readonly question: string
  readonly options: readonly string[]
  readonly allowInput: boolean
  readonly secret: boolean
  readonly value: string
  readonly cursor: number
  readonly index: number
  readonly keepInput?: boolean
}

export interface ViewModal {
  readonly title: string
  readonly lines: readonly string[]
  readonly selected?: number
  readonly selectCount?: number
  readonly selectIndices?: readonly number[]
  readonly dangerLines?: readonly number[]
  readonly tabs?: readonly string[]
  readonly tabIndex?: number
  // 弹窗内唯一的焦点来源。内容列表的 showSelection、标题前的 ▸ 和搜索光标
  // 都由它派生，保证同一时间只有一个光标。
  readonly tabFocus?: 'tabs' | 'search' | 'content'
  readonly search?: string
  readonly searchActive?: boolean
  readonly searchPlaceholder?: string
  readonly pinned?: number
  readonly reserve?: number
  // 当最后一个预留行是返回/关闭提示时，允许鼠标悬停和点击。
  readonly dismissible?: boolean
  readonly ensureVisible?: number
  readonly cells?: readonly {
    readonly index: number
    readonly row: number
    readonly start: number
    readonly end: number
  }[]
}

export type ViewSetupPhase = 'language' | 'trust' | 'provider' | 'credentials' | 'testing' | 'failed' | 'review' | 'preferences'

export interface ViewSetupPreset {
  readonly id: string
  readonly label: string
}

export interface ViewSetupField {
  readonly key: string
  readonly label: string
  readonly value: string
  readonly secret: boolean
}

export interface ViewSetup {
  readonly editingProvider?: string
  readonly phase: ViewSetupPhase
  readonly presets: readonly ViewSetupPreset[]
  readonly presetIndex: number
  readonly fields: readonly ViewSetupField[]
  readonly fieldIndex: number
  readonly message: string | null
}

export interface ViewState {
  readonly messages: readonly ViewMessage[]
  readonly mode: ViewMode
  readonly status: ViewStatus
  readonly busy: boolean
  readonly input: string
  readonly cursor: number
  readonly scroll: number
  readonly unread: number
  readonly modal: ViewModal | null
  readonly plugins: readonly string[]
  readonly cwd: string
  readonly sessionName: string
  readonly contextPct: number | null
  readonly contextDangerAt: number
  readonly effort: string | null
  readonly sessionTokens: number
  readonly setup: ViewSetup | null
  readonly transcript: boolean
  readonly transcriptScroll: number
  readonly expandTools: boolean
  readonly focusCard: number
  readonly expandedCards: readonly string[]
  readonly completionIndex: number
  readonly animationFrame: number
  readonly ask: ViewAsk | null
  readonly compaction: ViewCompaction | null
  readonly tasks: readonly ViewTask[]
  readonly expandTasks: boolean
}

export type ViewTaskStatus = 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed'

export interface ViewTask {
  readonly title: string
  readonly status: ViewTaskStatus
}

export interface ViewCompaction {
  readonly phase: 'running' | 'done' | 'failed' | 'interrupted'
  readonly text?: string
}

export type ViewEvent =
  | { readonly type: 'user'; readonly text: string }
  | { readonly type: 'assistant.delta'; readonly id: string; readonly text: string }
  | { readonly type: 'assistant.end'; readonly id: string }
  | { readonly type: 'thinking.delta'; readonly id: string; readonly text: string }
  | { readonly type: 'thinking.end'; readonly id: string }
  | { readonly type: 'tool'; readonly id?: string; readonly text: string; readonly title?: string }
  | { readonly type: 'tool.delta'; readonly id: string; readonly title: string; readonly text: string }
  | {
      readonly type: 'agent.start'
      readonly id: string
      readonly title: string
      readonly text: string
    }
  | { readonly type: 'agent.delta'; readonly id: string; readonly text: string }
  | {
      readonly type: 'agent.tool'
      readonly id: string
      readonly tool: string
      readonly text: string
    }
  | {
      readonly type: 'agent.end'
      readonly id: string
      readonly status: 'done' | 'cancelled' | 'failed'
    }
  | { readonly type: 'worked'; readonly text: string }
  | { readonly type: 'interrupted'; readonly text: string }
  | { readonly type: 'system'; readonly text: string; readonly tone?: ViewTone }
  | { readonly type: 'mode'; readonly mode: ViewMode }
  | { readonly type: 'status'; readonly status: Partial<ViewStatus> }
  | { readonly type: 'input'; readonly text: string }
  | { readonly type: 'cursor'; readonly cursor: number }
  | { readonly type: 'scroll'; readonly scroll: number }
  | { readonly type: 'unread'; readonly unread: number }
  | { readonly type: 'busy'; readonly busy: boolean }
  | { readonly type: 'compaction'; readonly compaction: ViewCompaction | null }
  | { readonly type: 'modal'; readonly modal: ViewModal | null }
  | { readonly type: 'plugins'; readonly plugins: readonly string[] }
  | { readonly type: 'cwd'; readonly text: string }
  | { readonly type: 'session'; readonly name: string }
  | {
      readonly type: 'usage'
      readonly inputTokens: number
      readonly outputTokens: number
      readonly contextWindow: number
      readonly sessionTokens: number
    }
  | { readonly type: 'context.threshold'; readonly compactionPct: number | null }
  | { readonly type: 'effort'; readonly effort: string | null }
  | { readonly type: 'setup'; readonly setup: ViewSetup | null }
  | { readonly type: 'transcript'; readonly open: boolean }
  | { readonly type: 'transcript.scroll'; readonly scroll: number }
  | { readonly type: 'expand.tools'; readonly expanded: boolean }
  | { readonly type: 'focus.card'; readonly index: number }
  | { readonly type: 'card.toggle'; readonly id: string }
  | { readonly type: 'completion.index'; readonly index: number }
  | { readonly type: 'animation.frame'; readonly frame: number }
  | { readonly type: 'history'; readonly messages: readonly ViewMessage[] }
  | { readonly type: 'ask'; readonly ask: ViewAsk | null }
  | { readonly type: 'tasks'; readonly items: readonly ViewTask[] }
  | { readonly type: 'tasks.toggle' }
  | { readonly type: 'tasks.clear' }

export function initialState(mode: ViewMode = 'inline'): ViewState {
  return {
    messages: [],
    mode,
    status: { mode: 'manual', model: '', elapsedMs: 0, tokens: 0 },
    busy: false,
    input: '',
    cursor: 0,
    scroll: 0,
    unread: 0,
    modal: null,
    plugins: [],
    cwd: '',
    sessionName: '',
    contextPct: null,
    contextDangerAt: CONTEXT_LIMIT_PERCENT,
    effort: null,
    sessionTokens: 0,
    setup: null,
    transcript: false,
    transcriptScroll: 0,
    expandTools: false,
    focusCard: -1,
    expandedCards: [],
    completionIndex: 0,
    animationFrame: 0,
    ask: null,
    compaction: null,
    tasks: [],
    expandTasks: false,
  }
}

function upsert(
  state: ViewState,
  id: string,
  text: string,
  done: boolean,
  role: 'assistant' | 'thinking' | 'agent' = 'assistant',
): ViewState {
  const index = state.messages.findIndex((message) => message.id === id)
  if (
    (role === 'assistant' || role === 'thinking') &&
    index === -1 &&
    text.trim().length === 0
  ) {
    return state
  }

  if (index === -1) {
    return {
      ...state,
      messages: [...state.messages, { id, role, text, done }],
    }
  }

  const existing = state.messages[index]
  if (existing === undefined) return state

  const updated = { ...existing, text: existing.text + text, done }
  const messages = [...state.messages]
  messages[index] = updated
  return { ...state, messages }
}

function markDone(state: ViewState, id: string): ViewState {
  const index = state.messages.findIndex((message) => message.id === id)
  if (index === -1) return state
  const existing = state.messages[index]
  if (existing === undefined || existing.done) return state

  const messages = [...state.messages]
  messages[index] = { ...existing, done: true }
  return { ...state, messages }
}

function sealLiveTools(messages: readonly ViewMessage[]): readonly ViewMessage[] {
  if (!messages.some((message) => message.role === 'tool' && !message.done)) {
    return messages
  }
  return messages.map((message) =>
    message.role === 'tool' && !message.done ? { ...message, done: true } : message,
  )
}

export function applyEvent(state: ViewState, event: ViewEvent): ViewState {
  switch (event.type) {
    case 'user':
      return {
        ...state,
        focusCard: -1,
        messages: [
          ...state.messages,
          { id: `user-${state.messages.length}`, role: 'user', text: event.text, done: true },
        ],
      }
    case 'assistant.delta':
      return upsert(state, event.id, event.text, false)
    case 'assistant.end':
      return markDone(state, event.id)
    case 'thinking.delta':
      return upsert(state, event.id, event.text, false, 'thinking')
    case 'thinking.end':
      return markDone(state, event.id)
    case 'tool.delta': {
      const MAX_LIVE = 40_000
      const index = state.messages.findIndex((message) => message.id === event.id)
      if (index === -1) {
        const clipped = event.text.length > MAX_LIVE ? event.text.slice(-MAX_LIVE) : event.text
        return {
          ...state,
          messages: [
            ...state.messages,
            {
              id: event.id,
              role: 'tool',
              title: event.title,
              text: clipped,
              done: false,
            },
          ],
        }
      }
      const existing = state.messages[index]
      if (existing === undefined) return state
      const combined = existing.text + event.text
      const clipped = combined.length > MAX_LIVE ? combined.slice(-MAX_LIVE) : combined
      const messages = [...state.messages]
      messages[index] = {
        ...existing,
        title: event.title,
        text: clipped,
        done: false,
      }
      return { ...state, messages }
    }
    case 'tool': {
      if (event.id !== undefined) {
        const index = state.messages.findIndex((message) => message.id === event.id)
        const existing = index >= 0 ? state.messages[index] : undefined
        if (existing !== undefined) {
          const messages = [...state.messages]
          messages[index] = {
            ...existing,
            text: event.text,
            ...(event.title === undefined ? {} : { title: event.title }),
            done: true,
          }
          return { ...state, messages }
        }
      }
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: event.id ?? `tool-${state.messages.length}`,
            role: 'tool',
            text: event.text,
            ...(event.title === undefined ? {} : { title: event.title }),
            done: true,
          },
        ],
      }
    }
    case 'agent.start':
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: event.id,
            role: 'agent',
            title: event.title,
            text: event.text,
            done: false,
            agentStatus: 'running',
          },
        ],
      }
    case 'agent.delta':
      return upsert(state, event.id, event.text, false, 'agent')
    case 'agent.tool': {
      const index = state.messages.findIndex((message) => message.id === event.id)
      const existing = index >= 0 ? state.messages[index] : undefined
      if (existing === undefined) return state
      const messages = [...state.messages]
      messages[index] = {
        ...existing,
        text: `${existing.text}\n\n▸ ${event.tool}\n${event.text}`,
        done: false,
      }
      return { ...state, messages }
    }
    case 'agent.end': {
      const index = state.messages.findIndex((message) => message.id === event.id)
      const existing = index >= 0 ? state.messages[index] : undefined
      if (existing === undefined) return state
      const messages = [...state.messages]
      messages[index] = {
        ...existing,
        done: true,
        agentStatus: event.status,
      }
      return { ...state, messages }
    }
    case 'worked':
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: `worked-${state.messages.length}`,
            role: 'worked',
            text: event.text,
            done: true,
          },
        ],
      }
    case 'interrupted':
      return {
        ...state,
        messages: [
          ...sealLiveTools(state.messages),
          {
            id: `interrupted-${state.messages.length}`,
            role: 'interrupted',
            text: event.text,
            done: true,
          },
        ],
      }
    case 'system':
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: `system-${state.messages.length}`,
            role: 'system',
            text: event.text,
            done: true,
            ...(event.tone === undefined ? {} : { tone: event.tone }),
          },
        ],
      }
    case 'mode':
      return { ...state, mode: event.mode }
    case 'status':
      return { ...state, status: { ...state.status, ...event.status } }
    case 'input':
      return { ...state, input: event.text }
    case 'cursor':
      return { ...state, cursor: event.cursor }
    case 'scroll':
      return { ...state, scroll: Math.max(0, event.scroll) }
    case 'unread':
      return { ...state, unread: Math.max(0, event.unread) }
    case 'busy':
      return event.busy
        ? { ...state, busy: true }
        : { ...state, busy: false, messages: sealLiveTools(state.messages) }
    case 'compaction':
      return { ...state, compaction: event.compaction }
    case 'modal':
      return { ...state, modal: event.modal }
    case 'plugins':
      return { ...state, plugins: event.plugins }
    case 'cwd':
      return { ...state, cwd: event.text }
    case 'session':
      return { ...state, sessionName: event.name }
    case 'usage':
      return {
        ...state,
        contextPct:
          event.inputTokens > 0 && event.contextWindow > 0
            ? Math.min(100, Math.round((event.inputTokens / event.contextWindow) * 1000) / 10)
            : null,
        sessionTokens: event.sessionTokens,
        status: { ...state.status, tokens: event.outputTokens },
      }
    case 'context.threshold':
      return {
        ...state,
        contextDangerAt: contextDangerThreshold(event.compactionPct),
      }
    case 'effort':
      return { ...state, effort: event.effort }
    case 'setup':
      return { ...state, setup: event.setup }
    case 'transcript':
      return { ...state, transcript: event.open, transcriptScroll: 0 }
    case 'transcript.scroll':
      return { ...state, transcriptScroll: Math.max(0, event.scroll) }
    case 'expand.tools':
      return { ...state, expandTools: event.expanded, expandedCards: [] }
    case 'focus.card':
      return { ...state, focusCard: Math.min(Math.max(-1, event.index), state.messages.length - 1) }
    case 'card.toggle':
      return {
        ...state,
        expandedCards: state.expandedCards.includes(event.id)
          ? state.expandedCards.filter((id) => id !== event.id)
          : [...state.expandedCards, event.id],
      }
    case 'completion.index':
      return { ...state, completionIndex: Math.max(0, event.index) }
    case 'animation.frame':
      return { ...state, animationFrame: Math.max(0, event.frame) }
    case 'ask':
      return { ...state, ask: event.ask }
    case 'tasks':
      return { ...state, tasks: [...event.items] }
    case 'tasks.toggle':
      return { ...state, expandTasks: !state.expandTasks }
    case 'tasks.clear':
      return { ...state, tasks: [], expandTasks: false }
    case 'history':
      return {
        ...state,
        messages: [...event.messages],
        scroll: 0,
        unread: 0,
        focusCard: -1,
        expandedCards: [],
        completionIndex: 0,
        transcript: false,
        transcriptScroll: 0,
        ask: null,
        tasks: [],
        expandTasks: false,
      }
  }
}
