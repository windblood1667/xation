import { CONTEXT_LIMIT_PERCENT, contextDangerThreshold } from './format.ts'

export type ViewMode = 'inline' | 'fullscreen'
export type ViewBlockRole = 'user' | 'node' | 'footer' | 'notice'

export interface ViewBlockBehavior {
  readonly role?: ViewBlockRole
  readonly collapsible?: boolean
  readonly markdown?: boolean
  readonly emptyIgnore?: boolean
  readonly closeOnBusyEnd?: boolean
}

export type ViewTone = 'info' | 'error' | 'success'

export interface ViewMessage {
  readonly id: string
  readonly kind: string
  readonly text: string
  readonly title?: string
  readonly done: boolean
  readonly tone?: ViewTone
  readonly agentStatus?: 'running' | 'done' | 'cancelled' | 'failed'
  readonly behavior?: ViewBlockBehavior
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
  readonly voice: ViewVoiceState
}

export type ViewVoiceState = 'idle' | 'recording' | 'transcribing' | 'recorded'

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
  | {
      readonly type: 'block.append'
      readonly id?: string
      readonly kind: string
      readonly text: string
      readonly title?: string
      readonly tone?: ViewTone
      readonly done?: boolean
      readonly agentStatus?: 'running' | 'done' | 'cancelled' | 'failed'
      readonly behavior?: ViewBlockBehavior
      readonly sealLive?: boolean
    }
  | {
      readonly type: 'block.delta'
      readonly id: string
      readonly kind: string
      readonly text: string
      readonly title?: string
      readonly maxLength?: number
      readonly skipEmptyStart?: boolean
      readonly behavior?: ViewBlockBehavior
    }
  | {
      readonly type: 'block.end'
      readonly id: string
      readonly agentStatus?: 'running' | 'done' | 'cancelled' | 'failed'
    }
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
  | { readonly type: 'voice'; readonly voice: ViewVoiceState }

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
    voice: 'idle',
  }
}

export function defaultBlockBehavior(kind: string): Required<ViewBlockBehavior> {
  switch (kind) {
    case 'user':
      return { role: 'user', collapsible: false, markdown: false, emptyIgnore: false, closeOnBusyEnd: false }
    case 'assistant':
      return { role: 'node', collapsible: false, markdown: true, emptyIgnore: false, closeOnBusyEnd: false }
    case 'thinking':
      return { role: 'node', collapsible: true, markdown: false, emptyIgnore: false, closeOnBusyEnd: false }
    case 'tool':
      return { role: 'node', collapsible: true, markdown: false, emptyIgnore: false, closeOnBusyEnd: true }
    case 'agent':
      return { role: 'node', collapsible: false, markdown: false, emptyIgnore: false, closeOnBusyEnd: false }
    case 'worked':
    case 'interrupted':
      return { role: 'footer', collapsible: false, markdown: false, emptyIgnore: false, closeOnBusyEnd: false }
    case 'system':
      return { role: 'notice', collapsible: false, markdown: false, emptyIgnore: true, closeOnBusyEnd: false }
    default:
      return { role: 'node', collapsible: false, markdown: false, emptyIgnore: false, closeOnBusyEnd: false }
  }
}

export function blockBehaviorOf(message: ViewMessage): Required<ViewBlockBehavior> {
  const base = defaultBlockBehavior(message.kind)
  if (message.behavior === undefined) return base
  return {
    role: message.behavior.role ?? base.role,
    collapsible: message.behavior.collapsible ?? base.collapsible,
    markdown: message.behavior.markdown ?? base.markdown,
    emptyIgnore: message.behavior.emptyIgnore ?? base.emptyIgnore,
    closeOnBusyEnd: message.behavior.closeOnBusyEnd ?? base.closeOnBusyEnd,
  }
}

function clipLiveText(text: string, maxLength?: number): string {
  if (maxLength === undefined || text.length <= maxLength) return text
  return text.slice(-maxLength)
}

function sealLiveBlocks(messages: readonly ViewMessage[]): readonly ViewMessage[] {
  if (!messages.some((message) => !message.done && blockBehaviorOf(message).closeOnBusyEnd)) {
    return messages
  }
  return messages.map((message) =>
    !message.done && blockBehaviorOf(message).closeOnBusyEnd
      ? { ...message, done: true }
      : message,
  )
}

export function applyEvent(state: ViewState, event: ViewEvent): ViewState {
  switch (event.type) {
    case 'block.append': {
      const done = event.done ?? true
      const baseMessages = event.sealLive ? sealLiveBlocks(state.messages) : state.messages
      const resetFocus =
        (event.behavior?.role ?? defaultBlockBehavior(event.kind).role) === 'user'
      if (event.id !== undefined) {
        const index = baseMessages.findIndex((message) => message.id === event.id)
        const existing = index >= 0 ? baseMessages[index] : undefined
        if (existing !== undefined) {
          const messages = [...baseMessages]
          messages[index] = {
            ...existing,
            text: event.text,
            done,
            ...(event.title === undefined ? {} : { title: event.title }),
            ...(event.tone === undefined ? {} : { tone: event.tone }),
            ...(event.agentStatus === undefined ? {} : { agentStatus: event.agentStatus }),
            ...(event.behavior === undefined ? {} : { behavior: event.behavior }),
          }
          return {
            ...state,
            ...(resetFocus ? { focusCard: -1 } : {}),
            messages,
          }
        }
      }
      const next: ViewMessage = {
        id: event.id ?? `${event.kind}-${baseMessages.length}`,
        kind: event.kind,
        text: event.text,
        done,
        ...(event.title === undefined ? {} : { title: event.title }),
        ...(event.tone === undefined ? {} : { tone: event.tone }),
        ...(event.agentStatus === undefined ? {} : { agentStatus: event.agentStatus }),
        ...(event.behavior === undefined ? {} : { behavior: event.behavior }),
      }
      return {
        ...state,
        ...(resetFocus ? { focusCard: -1 } : {}),
        messages: [...baseMessages, next],
      }
    }
    case 'block.delta': {
      const index = state.messages.findIndex((message) => message.id === event.id)
      if (index === -1 && event.skipEmptyStart && event.text.trim().length === 0) {
        return state
      }
      if (index === -1) {
        const created: ViewMessage = {
          id: event.id,
          kind: event.kind,
          text: clipLiveText(event.text, event.maxLength),
          done: false,
          ...(event.title === undefined ? {} : { title: event.title }),
          ...(event.behavior === undefined ? {} : { behavior: event.behavior }),
        }
        return {
          ...state,
          messages: [...state.messages, created],
        }
      }
      const existing = state.messages[index]
      if (existing === undefined) return state
      const messages = [...state.messages]
      messages[index] = {
        ...existing,
        text: clipLiveText(existing.text + event.text, event.maxLength),
        done: false,
        ...(event.title === undefined ? {} : { title: event.title }),
        ...(event.behavior === undefined ? {} : { behavior: event.behavior }),
      }
      return { ...state, messages }
    }
    case 'block.end': {
      const index = state.messages.findIndex((message) => message.id === event.id)
      if (index === -1) return state
      const existing = state.messages[index]
      if (existing === undefined) return state
      if (existing.done && (event.agentStatus === undefined || existing.agentStatus === event.agentStatus)) {
        return state
      }
      const messages = [...state.messages]
      messages[index] = {
        ...existing,
        done: true,
        ...(event.agentStatus === undefined ? {} : { agentStatus: event.agentStatus }),
      }
      return { ...state, messages }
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
        : { ...state, busy: false, messages: sealLiveBlocks(state.messages) }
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
    case 'voice':
      return { ...state, voice: event.voice }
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
