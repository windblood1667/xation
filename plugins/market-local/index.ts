import { attachToHub, serve } from '../../sdk/src/index.ts'
import { executeMarketCommand } from './commands.ts'
import type { MarketCommandRequest } from './commands.ts'
import { parseMarketLanguage } from './copy.ts'
import { createMarketService } from './service.ts'
import type { MarketService } from './service.ts'

let service: MarketService | undefined

function current(): MarketService {
  if (service === undefined) {
    throw new Error('市场插件还没装配完成')
  }
  return service
}

await serve({
  name: 'market-local',
  version: '0.1.0',
  requires: { host: '^1.0.0' },
  optionalRequires: { 'command-hub': '^0.1.0' },
  methods: {
    list: () => current().list(),
    dependents: (payload) => {
      const input = (payload ?? {}) as { name?: unknown }
      return current().dependents(String(input.name ?? ''))
    },
    install: (payload) => {
      const input = (payload ?? {}) as { source?: unknown; trust?: unknown; language?: unknown }
      return current().install({
        source: String(input.source ?? ''),
        trust: input.trust === true,
        language: parseMarketLanguage(input.language),
      })
    },
    reload: (payload) => {
      const input = (payload ?? {}) as { name?: unknown }
      return current().reload(String(input.name ?? ''))
    },
    remove: (payload) => {
      const input = (payload ?? {}) as {
        name?: unknown
        trust?: unknown
        force?: unknown
        language?: unknown
      }
      return current().remove({
        name: String(input.name ?? ''),
        trust: input.trust === true,
        force: input.force === true,
        language: parseMarketLanguage(input.language),
      })
    },
    executeCommand: (payload) =>
      executeMarketCommand(current(), (payload ?? {}) as MarketCommandRequest),
  },
  async onReady(runtime) {
    service = createMarketService({ host: runtime.client('host') })
    if (!runtime.has('command-hub')) return
    await attachToHub(
      runtime.client('command-hub'),
      { owner: 'market-local', commands: ['/market'], binding: runtime.binding() },
      'market-local',
    )
  },
})
