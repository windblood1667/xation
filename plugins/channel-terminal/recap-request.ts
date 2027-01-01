import type { Client } from '../../sdk/src/index.ts'
import type { TuiLanguage } from '../../tui/src/index.ts'
import { requestRecap } from './recap-model.ts'
import type { RecapRecord } from './recap-model.ts'

export function createRecapRequest(settings: Client, loop: Client) {
  return async function generateRecapText(language: TuiLanguage = 'en'): Promise<string | null> {
    const stored = (await settings.call('all', {})) as Record<string, string>
    const provider = (stored['recap.provider'] ?? 'current').trim() || 'current'
    if (provider !== 'endpoint') {
      return (await loop.call('recap', provider === 'current' ? {} : { model: provider })) as string | null
    }

    const records = (await loop.call('history', {})) as RecapRecord[]
    if (records.length === 0) return null
    return requestRecap(
      {
        baseUrl: stored['recap.baseUrl'] ?? '',
        model: stored['recap.model'] ?? '',
        apiKey: stored['recap.apiKey'] ?? '',
      },
      records,
      { language },
    )
  }
}
