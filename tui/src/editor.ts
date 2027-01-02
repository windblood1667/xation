import type { Key } from './keys.ts'

export interface EditorDraft {
  readonly text: string
  readonly cursor: number
}

export interface EditorState {
  readonly text: string
  readonly cursor: number
  readonly history: readonly string[]
  readonly historyIndex: number
  readonly draft: EditorDraft | null
}

export interface KeyResult {
  readonly editor: EditorState
  readonly submit?: string
}

export function createEditor(history: readonly string[] = []): EditorState {
  return { text: '', cursor: 0, history: [...history], historyIndex: -1, draft: null }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function applyKey(editor: EditorState, key: Key): KeyResult {
  switch (key.type) {
    case 'text': {
      const text = editor.text.slice(0, editor.cursor) + key.text + editor.text.slice(editor.cursor)
      return { editor: { ...editor, text, cursor: editor.cursor + key.text.length } }
    }

    case 'backspace': {
      if (editor.cursor === 0) return { editor }
      const text = editor.text.slice(0, editor.cursor - 1) + editor.text.slice(editor.cursor)
      return { editor: { ...editor, text, cursor: editor.cursor - 1 } }
    }

    case 'delete': {
      if (editor.cursor >= editor.text.length) return { editor }
      const text = editor.text.slice(0, editor.cursor) + editor.text.slice(editor.cursor + 1)
      return { editor: { ...editor, text } }
    }

    case 'left':
      return { editor: { ...editor, cursor: clamp(editor.cursor - 1, 0, editor.text.length) } }

    case 'right':
      return { editor: { ...editor, cursor: clamp(editor.cursor + 1, 0, editor.text.length) } }

    case 'home':
      return { editor: { ...editor, cursor: 0 } }

    case 'end':
      return { editor: { ...editor, cursor: editor.text.length } }

    case 'pageup':
    case 'pagedown':
    case 'ctrl-home':
    case 'ctrl-end':
    case 'ctrl-l':
    case 'move':
    case 'escape':
      return { editor }

    case 'up': {
      if (editor.history.length === 0) return { editor }
      const nextIndex = Math.min(editor.historyIndex + 1, editor.history.length - 1)
      if (nextIndex === editor.historyIndex) return { editor }
      const recalled = editor.history[editor.history.length - 1 - nextIndex] ?? ''
      const draft =
        editor.historyIndex < 0 ? { text: editor.text, cursor: editor.cursor } : editor.draft
      return {
        editor: { ...editor, historyIndex: nextIndex, text: recalled, cursor: recalled.length, draft },
      }
    }

    case 'down': {
      if (editor.historyIndex < 0) return { editor }
      const nextIndex = editor.historyIndex - 1
      if (nextIndex < 0) {
        const draft = editor.draft ?? { text: '', cursor: 0 }
        const cursor = clamp(draft.cursor, 0, draft.text.length)
        return { editor: { ...editor, historyIndex: -1, text: draft.text, cursor, draft: null } }
      }
      const recalled = editor.history[editor.history.length - 1 - nextIndex] ?? ''
      return { editor: { ...editor, historyIndex: nextIndex, text: recalled, cursor: recalled.length } }
    }

    case 'enter': {
      const text = editor.text.trim()
      if (text.length === 0) return { editor: { ...editor, text: '', cursor: 0, historyIndex: -1, draft: null } }

      return {
        editor: {
          text: '',
          cursor: 0,
          history: [...editor.history, text],
          historyIndex: -1,
          draft: null,
        },
        submit: text,
      }
    }

    case 'ctrl-c':
    case 'ctrl-d':
    case 'ctrl':
    case 'shift-tab':
    case 'mouse':
    case 'drag':
    case 'release':
    case 'wheel':
      return { editor }
  }
}
