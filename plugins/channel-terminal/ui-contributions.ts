import type { Client } from '../../sdk/src/index.ts'
import type { UiComponentHit, UiComponentView } from '../../tui/src/index.ts'
import type { UiSnapshot } from './contracts/ui/types.ts'

export interface UiRendererSink {
  setComponents(components: readonly UiComponentView[]): void
  setVariables(variables: Readonly<Record<string, string>>): void
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function applyUiSnapshot(renderer: UiRendererSink, snapshot: UiSnapshot): void {
  renderer.setComponents(snapshot.components)
  renderer.setVariables(
    Object.fromEntries(snapshot.variables.map((variable) => [variable.id, variable.value])),
  )
}

export function startUiContributions(
  client: Client,
  renderer: UiRendererSink,
  report: (message: string) => void,
): {
  readonly invoke: (hit: UiComponentHit) => Promise<void>
} {
  void (async () => {
    try {
      for await (const value of client.stream(
        'watch',
        {},
        { timeoutMs: 2_000_000_000 },
      )) {
        if (value === null || typeof value !== 'object') continue
        applyUiSnapshot(renderer, value as UiSnapshot)
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      report(messageOf(error))
    }
  })()

  return {
    async invoke(hit) {
      await client.call('invoke', {
        componentId: hit.componentId,
        actionId: hit.actionId,
      })
    },
  }
}
