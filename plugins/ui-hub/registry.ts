import type {
  UiActionRequest,
  UiComponentRegistration,
  UiSnapshot,
  UiVariableRegistration,
} from './contracts/ui/types.ts'

interface OwnedComponent {
  readonly owner: string
  readonly component: UiComponentRegistration
}

interface OwnedVariable {
  readonly owner: string
  readonly variable: UiVariableRegistration
}

interface OwnerPresence {
  readonly owner: string
  readonly queue: UiActionRequest[]
  wake: (() => void) | null
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/

function record(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${path} 必须是对象。下一步：检查 UI 注册参数`)
  }
  return value as Record<string, unknown>
}

function text(value: unknown, path: string, max = 4096): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new TypeError(`${path} 必须是不超过 ${max} 字符的字符串。下一步：检查 UI 注册参数`)
  }
  return value
}

function id(value: unknown, path: string): string {
  const result = text(value, path, 128)
  if (!ID.test(result)) {
    throw new TypeError(`${path} 只能包含字母、数字、点、下划线和连字符。下一步：检查 UI 注册参数`)
  }
  return result
}

function componentOf(value: unknown): UiComponentRegistration {
  const raw = record(value, 'component')
  const actions =
    raw['actions'] === undefined
      ? undefined
      : Array.isArray(raw['actions'])
        ? raw['actions'].map((item, index) => {
            const action = record(item, `component.actions[${index}]`)
            return {
              id: id(action['id'], `component.actions[${index}].id`),
              label: text(action['label'], `component.actions[${index}].label`, 160),
            }
          })
        : null
  if (actions === null) {
    throw new TypeError('component.actions 必须是数组。下一步：检查 UI 注册参数')
  }
  const height = raw['height']
  if (height !== undefined && (typeof height !== 'number' || !Number.isInteger(height) || height < 1 || height > 200)) {
    throw new TypeError('component.height 必须是 1 到 200 的整数。下一步：检查 UI 注册参数')
  }
  return {
    id: id(raw['id'], 'component.id'),
    title: text(raw['title'], 'component.title', 240),
    body: typeof raw['body'] === 'string' && raw['body'].length <= 16_384
      ? raw['body']
      : (() => {
          throw new TypeError('component.body 必须是不超过 16384 字符的字符串。下一步：检查 UI 注册参数')
        })(),
    ...(height === undefined ? {} : { height }),
    ...(actions === undefined ? {} : { actions }),
  }
}

function variableOf(value: unknown): UiVariableRegistration {
  const raw = record(value, 'variable')
  return {
    id: id(raw['id'], 'variable.id'),
    value: text(raw['value'], 'variable.value', 16_384),
  }
}

export function createUiRegistry() {
  const components = new Map<string, OwnedComponent>()
  const variables = new Map<string, OwnedVariable>()
  const owners = new Map<string, OwnerPresence>()
  const pendingActions = new Map<string, UiActionRequest[]>()
  const watchers = new Set<() => void>()
  let revision = 0
  let sequence = 0

  function snapshot(): UiSnapshot {
    return {
      revision,
      components: [...components.values()]
        .map((entry) => entry.component)
        .sort((left, right) => left.id.localeCompare(right.id)),
      variables: [...variables.values()]
        .map((entry) => entry.variable)
        .sort((left, right) => left.id.localeCompare(right.id)),
    }
  }

  function changed(): void {
    revision += 1
    for (const wake of watchers) wake()
  }

  function purgeOwner(owner: string): void {
    let changedState = false
    for (const [key, entry] of components) {
      if (entry.owner !== owner) continue
      components.delete(key)
      changedState = true
    }
    for (const [key, entry] of variables) {
      if (entry.owner !== owner) continue
      variables.delete(key)
      changedState = true
    }
    pendingActions.delete(owner)
    if (changedState) changed()
  }

  return {
    registerComponent(input: unknown): { readonly revision: number } {
      const raw = record(input, 'input')
      const owner = id(raw['owner'], 'owner')
      const component = componentOf(raw['component'])
      const existing = components.get(component.id)
      if (existing !== undefined && existing.owner !== owner) {
        throw new Error(`UI 组件 ${component.id} 已被 ${existing.owner} 占用。下一步：使用带插件前缀的组件 id`)
      }
      components.set(component.id, { owner, component })
      changed()
      return { revision }
    },

    unregisterComponent(input: unknown): { readonly removed: boolean } {
      const raw = record(input, 'input')
      const owner = id(raw['owner'], 'owner')
      const componentId = id(raw['id'], 'id')
      const existing = components.get(componentId)
      if (existing === undefined || existing.owner !== owner) return { removed: false }
      components.delete(componentId)
      changed()
      return { removed: true }
    },

    registerVariable(input: unknown): { readonly revision: number } {
      const raw = record(input, 'input')
      const owner = id(raw['owner'], 'owner')
      const variable = variableOf(raw['variable'])
      const existing = variables.get(variable.id)
      if (existing !== undefined && existing.owner !== owner) {
        throw new Error(`UI 变量 ${variable.id} 已被 ${existing.owner} 占用。下一步：使用带插件前缀的变量名`)
      }
      variables.set(variable.id, { owner, variable })
      changed()
      return { revision }
    },

    unregisterVariable(input: unknown): { readonly removed: boolean } {
      const raw = record(input, 'input')
      const owner = id(raw['owner'], 'owner')
      const variableId = id(raw['id'], 'id')
      const existing = variables.get(variableId)
      if (existing === undefined || existing.owner !== owner) return { removed: false }
      variables.delete(variableId)
      changed()
      return { removed: true }
    },

    snapshot,

    async *watch(signal?: AbortSignal): AsyncIterable<UiSnapshot> {
      let pending: UiSnapshot | null = snapshot()
      let wake: (() => void) | null = null
      const notify = (): void => {
        pending = snapshot()
        const resolve = wake
        wake = null
        resolve?.()
      }
      watchers.add(notify)
      const stop = (): void => {
        const resolve = wake
        wake = null
        resolve?.()
      }
      signal?.addEventListener('abort', stop, { once: true })
      try {
        while (!signal?.aborted) {
          const next = pending
          pending = null
          if (next !== null) {
            yield next
            continue
          }
          await new Promise<void>((resolve) => {
            wake = resolve
          })
        }
      } finally {
        watchers.delete(notify)
        signal?.removeEventListener('abort', stop)
      }
    },

    async *watchOwner(input: unknown, signal?: AbortSignal): AsyncIterable<UiActionRequest> {
      const raw = record(input, 'input')
      const owner = id(raw['owner'], 'owner')
      const presence: OwnerPresence = { owner, queue: [], wake: null }
      const pending = pendingActions.get(owner)
      pendingActions.delete(owner)
      if (pending !== undefined) presence.queue.push(...pending)
      owners.set(owner, presence)
      const stop = (): void => {
        const resolve = presence.wake
        presence.wake = null
        resolve?.()
      }
      signal?.addEventListener('abort', stop, { once: true })
      try {
        while (!signal?.aborted) {
          const next = presence.queue.shift()
          if (next !== undefined) {
            yield next
            continue
          }
          await new Promise<void>((resolve) => {
            presence.wake = resolve
          })
        }
      } finally {
        signal?.removeEventListener('abort', stop)
        if (owners.get(owner) === presence) owners.delete(owner)
        purgeOwner(owner)
      }
    },

    invoke(input: unknown): { readonly delivered: number } {
      const raw = record(input, 'input')
      const componentId = id(raw['componentId'], 'componentId')
      const actionId = id(raw['actionId'], 'actionId')
      const component = components.get(componentId)
      if (component === undefined) {
        throw new Error(`UI 组件 ${componentId} 未注册。下一步：检查提供它的插件是否已启动`)
      }
      const presence = owners.get(component.owner)
      if (presence === undefined) {
        const queue = pendingActions.get(component.owner) ?? []
        if (queue.length >= 128) {
          throw new Error(`UI 组件 ${componentId} 积压了过多操作。下一步：等待提供者连接`)
        }
        queue.push({
          requestId: `ui-${++sequence}`,
          componentId,
          actionId,
          ...(raw['payload'] === undefined ? {} : { payload: raw['payload'] }),
        })
        pendingActions.set(component.owner, queue)
        return { delivered: 1 }
      }
      if (presence.queue.length >= 128) {
        throw new Error(`UI 组件 ${componentId} 积压了过多操作。下一步：等待当前操作完成`)
      }
      presence.queue.push({
        requestId: `ui-${++sequence}`,
        componentId,
        actionId,
        ...(raw['payload'] === undefined ? {} : { payload: raw['payload'] }),
      })
      const wake = presence.wake
      presence.wake = null
      wake?.()
      return { delivered: 1 }
    },
  }
}
