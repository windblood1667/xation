export interface UiActionDescriptor {
  readonly id: string
  readonly label: string
}

export interface UiComponentRegistration {
  readonly id: string
  readonly title: string
  readonly body: string
  readonly height?: number
  readonly actions?: readonly UiActionDescriptor[]
}

export interface UiVariableRegistration {
  readonly id: string
  readonly value: string
}

export interface UiSnapshot {
  readonly revision: number
  readonly components: readonly UiComponentRegistration[]
  readonly variables: readonly UiVariableRegistration[]
}

export interface UiActionRequest {
  readonly requestId: string
  readonly componentId: string
  readonly actionId: string
  readonly payload?: unknown
}
