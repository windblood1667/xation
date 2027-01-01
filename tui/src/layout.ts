import type { TuiLanguage } from './copy.ts'
import { textWidth, truncate } from './wrap.ts'

export type LayoutDirection = 'row' | 'column'
export type LayoutSize = number | 'auto'
export type LayoutFlow = 'forward' | 'reverse'
export type LayoutLineStyle = 'plain' | 'accent' | 'muted' | 'faint' | 'surface' | 'green' | 'red'
export type ComposerStyle = 'rules' | 'box' | 'minimal' | 'divider' | 'prompt'
export type BannerStyle = 'editorial' | 'card' | 'minimal' | 'mascot' | 'off'
export type TimelineStyle = 'margin' | 'stream'
export type KvAlign = 'column' | 'spread'
export type TextRole = 'ink' | 'accent' | 'muted' | 'faint' | 'bold' | 'green' | 'red' | 'cyan'

export interface BlockStyle {
  readonly visible?: boolean
  readonly prefix?: string
  readonly color?: LayoutLineStyle
}

export type TitleBarState = 'idle' | 'working' | 'waiting' | 'done' | 'error'

export interface TitleBarStyle {
  readonly enabled?: boolean
  readonly template?: string
  readonly icons?: Readonly<Partial<Record<TitleBarState, string>>>
  readonly spinnerFrames?: readonly string[]
}

export type TextOverflowMode = 'wrap' | 'clip' | 'ellipsis'

export interface LayoutStyle {
  readonly composer?: ComposerStyle
  readonly prompt?: string
  readonly ruleChar?: string
  readonly banner?: BannerStyle
  readonly bannerTitle?: string
  readonly userPrefix?: string
  readonly assistantPrefix?: string
  readonly workedPrefix?: string
  readonly spinnerFrames?: readonly string[]
  readonly timelineStyle?: TimelineStyle
  readonly textOverflow?: TextOverflowMode
  readonly modeHint?: boolean
  readonly screenMargin?: number
  readonly kvGap?: number
  readonly kvMaxGap?: number
  readonly kvAlign?: KvAlign
  readonly kvToggleLeft?: string
  readonly kvToggleRight?: string
  readonly kvActiveKeyRole?: TextRole
  readonly kvActiveValueRole?: TextRole
  readonly kvInactiveKeyRole?: TextRole
  readonly kvInactiveValueRole?: TextRole
  readonly kvMarkerRole?: TextRole
  readonly kvCompactHeight?: number
  readonly kvTinyHeight?: number
  readonly kvMarginNarrowWidth?: number
  readonly kvMarginTinyWidth?: number
  readonly kvShortHint?: string
  readonly blocks?: Readonly<Record<string, BlockStyle>>
  readonly titleBar?: TitleBarStyle
}

export interface LayoutCondition {
  readonly minWidth: number
}

interface LayoutNodeBase {
  readonly grow?: number
  readonly width?: LayoutSize
  readonly height?: LayoutSize
}

export interface LayoutSlot extends LayoutNodeBase {
  readonly type: 'component'
  readonly component: string
  readonly direction?: LayoutFlow
}

export interface LayoutLine extends LayoutNodeBase {
  readonly type: 'line'
  readonly template: string
  readonly style?: LayoutLineStyle
}

export interface LayoutContainer extends LayoutNodeBase {
  readonly type: LayoutDirection
  readonly children: readonly LayoutNode[]
}

export interface LayoutSplit extends LayoutNodeBase {
  readonly type: 'split'
  readonly when: LayoutCondition
  readonly wide: LayoutNode
  readonly narrow: LayoutNode
}

export type LayoutNode = LayoutSlot | LayoutLine | LayoutContainer | LayoutSplit

export interface LayoutTheme {
  readonly version: 1
  readonly name: string
  readonly root: LayoutNode
  readonly style?: LayoutStyle
}

export interface LayoutBox {
  readonly type: 'component' | 'line'
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly component?: string
  readonly direction?: LayoutFlow
  readonly template?: string
  readonly style?: LayoutLineStyle
}

export interface LayoutComponentMetrics {
  readonly width: number
  readonly height: number
}

export type LayoutMeasure = (component: string, width: number) => LayoutComponentMetrics

export interface LayoutResult {
  readonly width: number
  readonly height: number
  readonly boxes: readonly LayoutBox[]
}

const COMPOSER_STYLES: readonly ComposerStyle[] = ['rules', 'box', 'minimal', 'divider', 'prompt']
const BANNER_STYLES: readonly BannerStyle[] = ['editorial', 'card', 'minimal', 'mascot', 'off']
const TITLE_BAR_STATES: readonly TitleBarState[] = ['idle', 'working', 'waiting', 'done', 'error']
const TIMELINE_STYLES: readonly TimelineStyle[] = ['margin', 'stream']
const TEXT_OVERFLOW_MODES: readonly TextOverflowMode[] = ['wrap', 'clip', 'ellipsis']
const TEXT_ROLES: readonly TextRole[] = ['ink', 'accent', 'muted', 'faint', 'bold', 'green', 'red', 'cyan']

const LINE_STYLES: readonly LayoutLineStyle[] = [
  'plain',
  'accent',
  'muted',
  'faint',
  'surface',
  'green',
  'red',
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function singleLine(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 1024 && !/[\p{Cc}\u2028\u2029]/u.test(value)
}

export function parseLayoutTheme(value: unknown, language: TuiLanguage = 'en'): LayoutTheme {
  function invalid(path: string): never {
    throw new TypeError(language === 'zh-CN'
      ? `主题布局无效，已使用默认布局。请检查 ${path}`
      : `Invalid theme layout. Using the default layout. Check ${path}`)
  }
  function positive(value: unknown, path: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 4096) return invalid(path)
    return value
  }
  function size(value: unknown, path: string): LayoutSize {
    return value === 'auto' ? value : positive(value, path)
  }

  let nodes = 0
  function node(raw: unknown, path: string, depth: number): LayoutNode {
    if (!isRecord(raw) || depth > 16 || ++nodes > 256) return invalid(path)
    const common = {
      ...(raw.grow === undefined ? {} : { grow: positive(raw.grow, path + '.grow') }),
      ...(raw.width === undefined ? {} : { width: size(raw.width, path + '.width') }),
      ...(raw.height === undefined ? {} : { height: size(raw.height, path + '.height') }),
    }
    if (raw.type === 'component' || (raw.type === undefined && raw.component !== undefined)) {
      if (!singleLine(raw.component) || !/^[\w][\w.:/-]{0,127}$/.test(raw.component)) return invalid(path + '.component')
      if (raw.direction !== undefined && raw.direction !== 'forward' && raw.direction !== 'reverse') {
        return invalid(path + '.direction')
      }
      return {
        ...common,
        type: 'component',
        component: raw.component,
        ...(raw.direction === undefined ? {} : { direction: raw.direction }),
      }
    }
    if (raw.type === 'line') {
      if (!singleLine(raw.template)) return invalid(path + '.template')
      if (raw.style !== undefined && !LINE_STYLES.includes(raw.style as LayoutLineStyle)) {
        return invalid(path + '.style')
      }
      return {
        ...common,
        type: 'line',
        template: raw.template,
        ...(raw.style === undefined ? {} : { style: raw.style as LayoutLineStyle }),
      }
    }
    if (raw.type === 'row' || raw.type === 'column') {
      if (!Array.isArray(raw.children) || !raw.children.length) return invalid(path + '.children')
      return {
        ...common, type: raw.type,
        children: raw.children.map((child: unknown, i) => node(child, path + '.children[' + i + ']', depth + 1)),
      }
    }
    if (raw.type === 'split') {
      if (!isRecord(raw.when)) return invalid(path + '.when')
      return {
        ...common, type: 'split',
        when: { minWidth: positive(raw.when.minWidth, path + '.when.minWidth') },
        wide: node(raw.wide, path + '.wide', depth + 1),
        narrow: node(raw.narrow, path + '.narrow', depth + 1),
      }
    }
    return invalid(path + '.type')
  }

  function parseStyle(raw: unknown, path: string): LayoutStyle | undefined {
    if (raw === undefined) return undefined
    if (!isRecord(raw)) return invalid(path)
    const composer = raw.composer
    if (composer !== undefined && !COMPOSER_STYLES.includes(composer as ComposerStyle)) {
      return invalid(path + '.composer')
    }
    const banner = raw.banner
    if (banner !== undefined && !BANNER_STYLES.includes(banner as BannerStyle)) {
      return invalid(path + '.banner')
    }
    const timelineStyle = raw.timelineStyle
    if (timelineStyle !== undefined && !TIMELINE_STYLES.includes(timelineStyle as TimelineStyle)) {
      return invalid(path + '.timelineStyle')
    }
    const textOverflow = raw.textOverflow
    if (textOverflow !== undefined && !TEXT_OVERFLOW_MODES.includes(textOverflow as TextOverflowMode)) {
      return invalid(path + '.textOverflow')
    }
    const textField = (key: string, max: number): string | undefined => {
      const value = raw[key]
      if (value === undefined) return undefined
      if (!singleLine(value) || value.length > max) return invalid(`${path}.${key}`)
      return value
    }
    const prompt = textField('prompt', 16)
    const ruleChar = textField('ruleChar', 4)
    if (ruleChar !== undefined && textWidth(ruleChar) !== 1) return invalid(path + '.ruleChar')
    const bannerTitle = textField('bannerTitle', 64)
    const userPrefix = textField('userPrefix', 12)
    const assistantPrefix = textField('assistantPrefix', 12)
    const workedPrefix = textField('workedPrefix', 12)
    let spinnerFrames: string[] | undefined
    if (raw.spinnerFrames !== undefined) {
      if (!Array.isArray(raw.spinnerFrames) || raw.spinnerFrames.length === 0 || raw.spinnerFrames.length > 16) {
        return invalid(path + '.spinnerFrames')
      }
      spinnerFrames = raw.spinnerFrames.map((item, i) => {
        if (!singleLine(item) || item.length === 0 || item.length > 4) {
          return invalid(`${path}.spinnerFrames[${i}]`)
        }
        return item
      })
    }
    if (raw.modeHint !== undefined && typeof raw.modeHint !== 'boolean') {
      return invalid(path + '.modeHint')
    }
    const intRange = (key: string, min: number, max: number): number | undefined => {
      const value = raw[key]
      if (value === undefined) return undefined
      if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
        return invalid(`${path}.${key}`)
      }
      return value
    }
    const roleField = (key: string): TextRole | undefined => {
      const value = raw[key]
      if (value === undefined) return undefined
      if (typeof value !== 'string' || !TEXT_ROLES.includes(value as TextRole)) {
        return invalid(`${path}.${key}`)
      }
      return value as TextRole
    }
    const screenMargin = intRange('screenMargin', 0, 8)
    const kvGap = intRange('kvGap', 1, 12)
    const kvMaxGap = intRange('kvMaxGap', 1, 24)
    if (kvGap !== undefined && kvMaxGap !== undefined && kvMaxGap < kvGap) {
      return invalid(path + '.kvMaxGap')
    }
    const kvAlign = raw.kvAlign
    if (kvAlign !== undefined && kvAlign !== 'column' && kvAlign !== 'spread') {
      return invalid(path + '.kvAlign')
    }
    const kvToggleLeft = textField('kvToggleLeft', 8)
    const kvToggleRight = textField('kvToggleRight', 8)
    const kvActiveKeyRole = roleField('kvActiveKeyRole')
    const kvActiveValueRole = roleField('kvActiveValueRole')
    const kvInactiveKeyRole = roleField('kvInactiveKeyRole')
    const kvInactiveValueRole = roleField('kvInactiveValueRole')
    const kvMarkerRole = roleField('kvMarkerRole')
    const kvCompactHeight = intRange('kvCompactHeight', 6, 40)
    const kvTinyHeight = intRange('kvTinyHeight', 4, 20)
    const kvMarginNarrowWidth = intRange('kvMarginNarrowWidth', 10, 80)
    const kvMarginTinyWidth = intRange('kvMarginTinyWidth', 6, 60)
    const kvShortHint = textField('kvShortHint', 64)
    let blocks: Record<string, BlockStyle> | undefined
    if (raw.blocks !== undefined) {
      if (!isRecord(raw.blocks)) return invalid(path + '.blocks')
      blocks = {}
      for (const [key, entry] of Object.entries(raw.blocks)) {
        if (!singleLine(key) || key.length === 0 || key.length > 32) {
          return invalid(`${path}.blocks.${key}`)
        }
        if (!isRecord(entry)) return invalid(`${path}.blocks.${key}`)
        if (entry.visible !== undefined && typeof entry.visible !== 'boolean') {
          return invalid(`${path}.blocks.${key}.visible`)
        }
        if (entry.prefix !== undefined && (!singleLine(entry.prefix) || entry.prefix.length > 12)) {
          return invalid(`${path}.blocks.${key}.prefix`)
        }
        if (entry.color !== undefined && !LINE_STYLES.includes(entry.color as LayoutLineStyle)) {
          return invalid(`${path}.blocks.${key}.color`)
        }
        blocks[key] = {
          ...(entry.visible === undefined ? {} : { visible: entry.visible }),
          ...(entry.prefix === undefined ? {} : { prefix: entry.prefix }),
          ...(entry.color === undefined ? {} : { color: entry.color as LayoutLineStyle }),
        }
      }
    }
    let titleBar: TitleBarStyle | undefined
    if (raw.titleBar !== undefined) {
      if (!isRecord(raw.titleBar)) return invalid(path + '.titleBar')
      const entry = raw.titleBar
      if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') {
        return invalid(path + '.titleBar.enabled')
      }
      if (
        entry.template !== undefined &&
        (!singleLine(entry.template) || entry.template.length > 128)
      ) {
        return invalid(path + '.titleBar.template')
      }
      let titleIcons: Partial<Record<TitleBarState, string>> | undefined
      if (entry.icons !== undefined) {
        if (!isRecord(entry.icons)) return invalid(path + '.titleBar.icons')
        titleIcons = {}
        for (const [key, icon] of Object.entries(entry.icons)) {
          if (!TITLE_BAR_STATES.includes(key as TitleBarState)) {
            return invalid(`${path}.titleBar.icons.${key}`)
          }
          if (!singleLine(icon) || icon.length === 0 || icon.length > 8) {
            return invalid(`${path}.titleBar.icons.${key}`)
          }
          titleIcons[key as TitleBarState] = icon
        }
      }
      let titleSpinnerFrames: string[] | undefined
      if (entry.spinnerFrames !== undefined) {
        if (
          !Array.isArray(entry.spinnerFrames) ||
          entry.spinnerFrames.length === 0 ||
          entry.spinnerFrames.length > 16
        ) {
          return invalid(path + '.titleBar.spinnerFrames')
        }
        titleSpinnerFrames = entry.spinnerFrames.map((item, i) => {
          if (!singleLine(item) || item.length === 0 || item.length > 4) {
            return invalid(`${path}.titleBar.spinnerFrames[${i}]`)
          }
          return item
        })
      }
      titleBar = {
        ...(entry.enabled === undefined ? {} : { enabled: entry.enabled }),
        ...(entry.template === undefined ? {} : { template: entry.template }),
        ...(titleIcons === undefined ? {} : { icons: titleIcons }),
        ...(titleSpinnerFrames === undefined ? {} : { spinnerFrames: titleSpinnerFrames }),
      }
    }
    return {
      ...(composer === undefined ? {} : { composer: composer as ComposerStyle }),
      ...(prompt === undefined ? {} : { prompt }),
      ...(ruleChar === undefined ? {} : { ruleChar }),
      ...(banner === undefined ? {} : { banner: banner as BannerStyle }),
      ...(bannerTitle === undefined ? {} : { bannerTitle }),
      ...(userPrefix === undefined ? {} : { userPrefix }),
      ...(assistantPrefix === undefined ? {} : { assistantPrefix }),
      ...(workedPrefix === undefined ? {} : { workedPrefix }),
      ...(spinnerFrames === undefined ? {} : { spinnerFrames }),
      ...(timelineStyle === undefined ? {} : { timelineStyle: timelineStyle as TimelineStyle }),
      ...(textOverflow === undefined ? {} : { textOverflow: textOverflow as TextOverflowMode }),
      ...(raw.modeHint === undefined ? {} : { modeHint: raw.modeHint }),
      ...(screenMargin === undefined ? {} : { screenMargin }),
      ...(kvGap === undefined ? {} : { kvGap }),
      ...(kvMaxGap === undefined ? {} : { kvMaxGap }),
      ...(kvAlign === undefined ? {} : { kvAlign: kvAlign as KvAlign }),
      ...(kvToggleLeft === undefined ? {} : { kvToggleLeft }),
      ...(kvToggleRight === undefined ? {} : { kvToggleRight }),
      ...(kvActiveKeyRole === undefined ? {} : { kvActiveKeyRole }),
      ...(kvActiveValueRole === undefined ? {} : { kvActiveValueRole }),
      ...(kvInactiveKeyRole === undefined ? {} : { kvInactiveKeyRole }),
      ...(kvInactiveValueRole === undefined ? {} : { kvInactiveValueRole }),
      ...(kvMarkerRole === undefined ? {} : { kvMarkerRole }),
      ...(kvCompactHeight === undefined ? {} : { kvCompactHeight }),
      ...(kvTinyHeight === undefined ? {} : { kvTinyHeight }),
      ...(kvMarginNarrowWidth === undefined ? {} : { kvMarginNarrowWidth }),
      ...(kvMarginTinyWidth === undefined ? {} : { kvMarginTinyWidth }),
      ...(kvShortHint === undefined ? {} : { kvShortHint }),
      ...(blocks === undefined ? {} : { blocks }),
      ...(titleBar === undefined ? {} : { titleBar }),
    }
  }

  if (!isRecord(value) || value.version !== 1) return invalid('theme.version')
  if (!singleLine(value.name) || !value.name.trim()) return invalid('theme.name')
  const style = parseStyle(value.style, 'theme.style')
  return {
    version: 1,
    name: value.name,
    root: node(value.root, 'theme.root', 1),
    ...(style === undefined ? {} : { style }),
  }
}

function mergeSize(base: LayoutNodeBase, node: LayoutNode): LayoutNode {
  return {
    ...node,
    ...(base.grow === undefined ? {} : { grow: base.grow }),
    ...(base.width === undefined ? {} : { width: base.width }),
    ...(base.height === undefined ? {} : { height: base.height }),
  }
}

function resolveNode(node: LayoutNode, width: number): Exclude<LayoutNode, LayoutSplit> {
  if (node.type !== 'split') return node
  const selected = width >= node.when.minWidth ? node.wide : node.narrow
  const resolved = resolveNode(selected, width)
  return mergeSize(node, resolved) as Exclude<LayoutNode, LayoutSplit>
}

function staticLineWidth(template: string): number {
  const literal = template
    .replace(/\{[A-Za-z][A-Za-z0-9_.-]*\}/g, '')
    .replace(/\{fill\}/g, '')
  return Math.max(1, literal.length)
}

function autoHeight(node: Exclude<LayoutNode, LayoutSplit>, width: number, measure: LayoutMeasure): number {
  if (typeof node.height === 'number') return node.height
  if (node.type === 'line') return 1
  if (node.type === 'component') {
    return Math.max(0, Math.round(measure(node.component, width).height))
  }
  if (node.type === 'row') {
    return node.children.reduce((max, child) => {
      const resolved = resolveNode(child, width)
      return Math.max(max, autoHeight(resolved, width, measure))
    }, 0)
  }
  return node.children.reduce((sum, child) => {
    const resolved = resolveNode(child, width)
    return sum + autoHeight(resolved, width, measure)
  }, 0)
}

function autoWidth(
  node: Exclude<LayoutNode, LayoutSplit>,
  availableWidth: number,
  measure: LayoutMeasure,
): number {
  if (typeof node.width === 'number') return node.width
  if (node.type === 'line') return staticLineWidth(node.template)
  if (node.type === 'component') {
    return Math.max(0, Math.round(measure(node.component, availableWidth).width))
  }
  if (node.type === 'column') {
    return node.children.reduce(
      (max, child) => Math.max(max, autoWidth(resolveNode(child, availableWidth), availableWidth, measure)),
      0,
    )
  }
  return node.children.reduce(
    (sum, child) => sum + autoWidth(resolveNode(child, availableWidth), availableWidth, measure),
    0,
  )
}

function allocate(
  nodes: readonly Exclude<LayoutNode, LayoutSplit>[],
  total: number,
  measureSize: (node: Exclude<LayoutNode, LayoutSplit>) => number,
  isFlexible: (node: Exclude<LayoutNode, LayoutSplit>) => boolean,
): number[] {
  const sizes = nodes.map((node) => (isFlexible(node) ? 0 : Math.max(0, measureSize(node))))
  const fixed = sizes.reduce((sum, value) => sum + value, 0)
  const flexible = nodes
    .map((node, index) => ({ node, index }))
    .filter(({ node }) => isFlexible(node))
  if (flexible.length === 0) return sizes

  const remaining = Math.max(0, total - fixed)
  const weight = flexible.reduce((sum, { node }) => sum + (node.grow ?? 1), 0)
  let used = 0
  flexible.forEach(({ node, index }, position) => {
    const share = position === flexible.length - 1
      ? remaining - used
      : Math.floor((remaining * (node.grow ?? 1)) / Math.max(1, weight))
    sizes[index] = Math.max(0, share)
    used += sizes[index] ?? 0
  })

  let overflow = sizes.reduce((sum, value) => sum + value, 0) - total
  for (let index = sizes.length - 1; index >= 0 && overflow > 0; index -= 1) {
    const current = sizes[index] ?? 0
    const cut = Math.min(current, overflow)
    sizes[index] = current - cut
    overflow -= cut
  }
  return sizes
}

export function layoutNaturalHeight(
  theme: LayoutTheme,
  width: number,
  measure: LayoutMeasure,
): number {
  return autoHeight(resolveNode(theme.root, width), width, measure)
}

export function computeLayout(
  theme: LayoutTheme,
  width: number,
  height: number,
  measure: LayoutMeasure,
): LayoutResult {
  const safeWidth = Math.max(0, Math.floor(width))
  const safeHeight = Math.max(0, Math.floor(height))
  const boxes: LayoutBox[] = []

  function place(node: LayoutNode, x: number, y: number, nodeWidth: number, nodeHeight: number): void {
    if (nodeWidth <= 0 || nodeHeight <= 0) return
    const resolved = resolveNode(node, nodeWidth)
    if (resolved.type === 'component') {
      boxes.push({
        type: 'component',
        x,
        y,
        width: nodeWidth,
        height: nodeHeight,
        component: resolved.component,
        direction: resolved.direction ?? 'forward',
      })
      return
    }
    if (resolved.type === 'line') {
      boxes.push({
        type: 'line',
        x,
        y,
        width: nodeWidth,
        height: nodeHeight,
        template: resolved.template,
        ...(resolved.style === undefined ? {} : { style: resolved.style }),
      })
      return
    }
    if (resolved.type === 'column') {
      const children = resolved.children.map((child) => resolveNode(child, nodeWidth))
      const sizes = allocate(
        children,
        nodeHeight,
        (child) => autoHeight(
          child,
          typeof child.width === 'number' ? Math.min(nodeWidth, child.width) : nodeWidth,
          measure,
        ),
        (child) => (child.grow ?? 0) > 0,
      )
      let cursor = y
      children.forEach((child, index) => {
        const childHeight = sizes[index] ?? 0
        const childWidth = typeof child.width === 'number'
          ? Math.min(nodeWidth, child.width)
          : nodeWidth
        place(child, x, cursor, childWidth, childHeight)
        cursor += childHeight
      })
      return
    }
    const children = resolved.children.map((child) => resolveNode(child, nodeWidth))
    const sizes = allocate(
      children,
      nodeWidth,
      (child) => autoWidth(child, nodeWidth, measure),
      (child) => (child.grow ?? 0) > 0,
    )
    let cursor = x
    children.forEach((child, index) => {
      const childWidth = sizes[index] ?? 0
      const childHeight = typeof child.height === 'number'
        ? Math.min(nodeHeight, child.height)
        : nodeHeight
      place(child, cursor, y, childWidth, childHeight)
      cursor += childWidth
    })
  }

  place(theme.root, 0, 0, safeWidth, safeHeight)
  return { width: safeWidth, height: safeHeight, boxes }
}

export function renderLayoutTemplate(
  template: string,
  width: number,
  values: Readonly<Record<string, string>>,
): string {
  const marker = '\u0000XATION_FILL\u0000'
  const withMarker = template.replace(/\{fill\}/g, marker)
  const expanded = withMarker.replace(
    /\{([A-Za-z][A-Za-z0-9_.-]*)\}/g,
    (whole, key: string) => values[key] ?? whole,
  )
  const markerIndex = expanded.indexOf(marker)
  if (markerIndex < 0) {
    return textWidth(expanded) > width ? truncate(expanded, width) : expanded
  }
  const prefix = expanded.slice(0, markerIndex)
  const suffix = expanded.slice(markerIndex + marker.length).replaceAll(marker, '')
  const remaining = Math.max(0, width - textWidth(prefix) - textWidth(suffix))
  const line = `${prefix}${' '.repeat(remaining)}${suffix}`
  return textWidth(line) > width ? truncate(line, width) : line
}

export function layoutHasComponent(node: LayoutNode, name: string): boolean {
  if (node.type === 'component') return node.component === name
  if (node.type === 'line') return false
  if (node.type === 'split') {
    return layoutHasComponent(node.wide, name) || layoutHasComponent(node.narrow, name)
  }
  return node.children.some((child) => layoutHasComponent(child, name))
}

