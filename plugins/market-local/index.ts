import { serve } from '../../sdk/src/index.ts'
import { parseMarketLanguage } from './copy.ts'
import { createMarketService } from './service.ts'
import type { MarketService } from './service.ts'

let service: MarketService | undefined

function current(): MarketService {
  if (service === undefined) {
    throw new Error('市场插件还没装配完成。下一步：确认宿主已启动')
  }
  return service
}

await serve({
  name: 'market-local',
  version: '0.1.0',
  provides: { market: '1.0.0' },
  requires: { host: '^1.0.0' },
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
  },
  onReady(runtime) {
    service = createMarketService({ host: runtime.client('host') })
  },
})
