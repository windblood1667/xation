import type { Client } from '../../sdk/src/index.ts'
import type { Key, Theme, ViewEvent } from '../../tui/src/index.ts'
import type { TuiLanguage } from '../../tui/src/index.ts'
import { paintInfoLine } from './info-line.ts'
import { messageOf } from './message.ts'
import { UserFacingError } from './message.ts'
import { asUsageCalendarPanel, asUsageDetailPanel } from './usage-response.ts'
import { renderUsageCalendar } from './usage-view.ts'
import type { UsageCalendarPanel } from './usage-view.ts'
import { terminalCopy } from './copy.ts'

function localDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, '0')}`
}

export function createUsagePanel(
  client: Pick<Client, 'call'> | null,
  set: (event: ViewEvent) => void,
  theme: () => Theme,
  height: () => number,
  language: () => TuiLanguage = () => 'en',
) {
  let before = 0
  let month: UsageCalendarPanel | null = null
  let selected = ''
  let detail = false
  let hovered = -1
  let pending: AbortController | undefined

  function draw(resetScroll = true): void {
    if (!month) return
    const row = month.cells.find((cell) => cell.date === selected)?.row ?? 0
    const hoveredDate = hovered >= 0 ? month.cells[hovered]?.date ?? '' : ''
    if (resetScroll) {
      set({ type: 'scroll', scroll: Math.max(0, row - Math.max(1, height()) + 1) })
    }
    set({
      type: 'modal',
      modal: {
        title: month.title,
        lines: renderUsageCalendar(
          month,
          theme(),
          selected,
          localDay(new Date()),
          language(),
          hoveredDate,
        ),
        pinned: 1,
        reserve: 1,
        dismissible: true,
        cells: month.cells.map((cell, index) => ({
          index,
          row: cell.row,
          start: 2 + cell.col * 4,
          end: 2 + cell.col * 4 + 3,
        })),
      },
    })
  }

  // 退出后，迟到的插件响应不能重新打开面板。
  async function load(date: string, day: boolean, signal: AbortSignal): Promise<void> {
    if (!client) return
    const currentLanguage = language()
    const copy = terminalCopy(currentLanguage)
    let timeout: NodeJS.Timeout | undefined
    let cancel: (() => void) | undefined
    const cancelled = new Promise<void>((resolve, reject) => {
      cancel = resolve
      signal.addEventListener('abort', cancel, { once: true })
      timeout = setTimeout(() => {
        reject(new UserFacingError(copy.usage.timeout))
      }, 5000)
    })
    try {
      const reply = day
        ? client.call('details', { date, language: currentLanguage })
        : client.call('calendar', {
            year: Number(date.slice(0, 4)),
            month: Number(date.slice(5, 7)),
            language: currentLanguage,
          })
      const raw = await Promise.race([reply, cancelled])
      if (signal.aborted) return
      if (day) {
        const panel = asUsageDetailPanel(raw)
        if (!panel) throw new UserFacingError(copy.usage.badDetails)
        const colors = theme()
        const lines = panel.lines.map((line) => paintInfoLine(line, colors))
        if (panel.warning !== undefined) lines.push(colors.yellow(panel.warning))
        lines.push(colors.faint(panel.hint))
        selected = date
        detail = true
        set({ type: 'scroll', scroll: 0 })
        set({
          type: 'modal',
          modal: {
            title: panel.title,
            lines,
            pinned: 1,
            reserve: 1,
            dismissible: true,
          },
        })
      } else {
        const panel = asUsageCalendarPanel(raw)
        if (!panel) throw new UserFacingError(copy.usage.badCalendar)
        month = panel
        selected = date
        detail = false
        hovered = -1
        draw()
      }
    } catch (error) {
      if (!signal.aborted) {
        const text = copy.usage.readFailed(
          day ? copy.usage.detailsKind : copy.usage.calendarKind,
          messageOf(error),
        )
        set({ type: 'block.append', kind: 'system', text, tone: 'error' })
      }
    } finally {
      clearTimeout(timeout)
      if (cancel) signal.removeEventListener('abort', cancel)
      if (pending?.signal === signal) pending = undefined
    }
  }

  function request(date: string, day: boolean): Promise<void> {
    pending?.abort()
    pending = new AbortController()
    if (!day) hovered = -1
    return load(date, day, pending.signal)
  }

  function open(scroll: number): Promise<void> {
    const copy = terminalCopy(language())
    if (!client) {
      set({ type: 'block.append', kind: 'system', text: copy.usage.pluginMissing })
      return Promise.resolve()
    }
    before = scroll
    hovered = -1
    return request(localDay(new Date()), false)
  }

  function key(key: Key): void {
    if (key.type === 'escape' || key.type === 'ctrl-c') {
      pending?.abort()
      pending = undefined
      hovered = -1
      if (detail) {
        detail = false
        draw()
      } else {
        month = null
        set({ type: 'modal', modal: null })
        set({ type: 'scroll', scroll: before })
      }
      return
    }
    if (!month || detail || pending) return
    if (key.type === 'enter') {
      void request(selected, true)
      return
    }
    const back = key.type === 'pageup' || (key.type === 'text' && key.text === '[')
    const forward = key.type === 'pagedown' || (key.type === 'text' && key.text === ']')
    if (back || forward) {
      const year = Number(selected.slice(0, 4))
      const monthIndex = Number(selected.slice(5, 7)) - 1
      const next = new Date(year, monthIndex + (back ? -1 : 1), 1)
      void request(localDay(next), false)
      return
    }
    if (key.type !== 'left' && key.type !== 'right' && key.type !== 'up' && key.type !== 'down') return
    const delta = { left: -1, right: 1, up: -7, down: 7 }[key.type]
    const index = month.cells.findIndex((cell) => cell.date === selected)
    const next = month.cells[index + delta]
    if (index < 0 || !next) return
    selected = next.date
    draw()
  }

  function click(index: number | null): boolean {
    if (index === null || detail || pending) return false
    const cell = month?.cells[index]
    if (!cell) return false
    void request(cell.date, true)
    return true
  }

  function hover(index: number | null): boolean {
    if (
      month === null ||
      detail ||
      pending !== undefined ||
      index === null ||
      index < 0 ||
      index >= month.cells.length
    ) {
      if (hovered === -1) return false
      hovered = -1
      if (month !== null && !detail) draw(false)
      return true
    }
    if (hovered === index) return false
    hovered = index
    draw(false)
    return true
  }

  return {
    get active() { return month !== null || pending !== undefined },
    open,
    key,
    click,
    hover,
  }
}
