import type { LayoutTheme } from './layout.ts'

// Fallback used when a caller renders without loading a theme file. The
// terminal plugin always supplies the selected theme explicitly.
export const DEFAULT_THEME_LAYOUT: LayoutTheme = {
  version: 1,
  name: 'default',
  style: {
    textOverflow: 'wrap',
    screenMargin: 2,
    kvGap: 2,
    kvMaxGap: 4,
    kvAlign: 'column',
    kvToggleLeft: '< ',
    kvToggleRight: ' >',
    kvActiveKeyRole: 'bold',
    kvActiveValueRole: 'bold',
    kvInactiveKeyRole: 'muted',
    kvInactiveValueRole: 'faint',
    kvMarkerRole: 'accent',
    kvCompactHeight: 13,
    kvTinyHeight: 9,
    kvMarginNarrowWidth: 28,
    kvMarginTinyWidth: 18,
    kvShortHint: '↑↓ · ←→ · Enter',
    titleBar: {
      enabled: true,
      template: '{icon} {app} · {cwd}',
      icons: {
        idle: '◇',
        working: '◇',
        waiting: '◆',
        done: '✓',
        error: '×',
      },
      spinnerFrames: ['◇', '◇', '◇', '◈', '◆', '◈'],
    },
  },
  root: {
    type: 'column',
    children: [
      { type: 'line', template: '', height: 1 },
      { type: 'component', component: 'transcript', grow: 1, direction: 'forward' },
      { type: 'component', component: 'message-gap', height: 'auto' },
      { type: 'component', component: 'panel', height: 'auto' },
      { type: 'component', component: 'back-to-bottom', height: 'auto' },
      { type: 'component', component: 'suggestions', height: 'auto' },
      { type: 'component', component: 'ask', height: 'auto' },
      { type: 'component', component: 'voice', height: 'auto' },
      { type: 'component', component: 'composer', height: 'auto' },
      { type: 'component', component: 'statusline', height: 1 },
      { type: 'component', component: 'shortcuts', height: 1 },
    ],
  },
}
