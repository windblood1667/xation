import type { Key } from './keys.ts'

export interface EditorState {
  readonly text: string
  readonly history: readonly string[]
  readonly historyIndex: number
}

export interface KeyResult {
  readonly editor: EditorState
  readonly submit?: string
}

export function createEditor(history: readonly string[] = []): EditorState {
  return { text: '', history: [...history], historyIndex: -1 }
}

export function applyKey(editor: EditorState, key: Key): KeyResult {
  switch (key.type) {
    case 'text':
      return { editor: { ...editor, text: editor.text + key.text } }

    case 'backspace':
      return { editor: { ...editor, text: editor.text.slice(0, -1) } }

    case 'delete':
    case 'right':
    case 'left':
    case 'escape':
      return { editor }

    case 'up': {
      if (editor.history.length === 0) return { editor }
      const nextIndex = Math.min(editor.historyIndex + 1, editor.history.length - 1)
      const recalled = editor.history[editor.history.length - 1 - nextIndex] ?? ''
      return { editor: { ...editor, historyIndex: nextIndex, text: recalled } }
    }

    case 'down': {
      if (editor.historyIndex < 0) return { editor }
      const nextIndex = editor.historyIndex - 1
      const recalled = nextIndex < 0 ? '' : editor.history[editor.history.length - 1 - nextIndex] ?? ''
      return { editor: { ...editor, historyIndex: nextIndex, text: recalled } }
    }

    case 'enter': {
      const text = editor.text.trim()
      if (text.length === 0) return { editor: { ...editor, text: '', historyIndex: -1 } }

      return {
        editor: {
          text: '',
          history: [...editor.history, text],
          historyIndex: -1,
        },
        submit: text,
      }
    }

    case 'ctrl-c':
    case 'ctrl-d':
      return { editor }
  }
}
