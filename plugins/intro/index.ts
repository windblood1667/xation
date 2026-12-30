import { serve } from '../../sdk/src/index.ts'
import { createIntro } from './intro.ts'
import { introCopy, parseIntroLanguage } from './copy.ts'

let intro: ReturnType<typeof createIntro> | undefined

function languageOf(payload: unknown) {
  return parseIntroLanguage((payload as { language?: unknown } | null)?.language)
}

function notReady(payload: unknown): Error {
  return new Error(introCopy(languageOf(payload)).notReady)
}

await serve({
  name: 'intro',
  version: '0.0.1',
  provides: { setup: '1.0.0' },
  requires: { settings: '^1.0.0' },
  methods: {
    fields: (payload) => {
      if (intro === undefined) throw notReady(payload)
      return intro.fields(languageOf(payload))
    },
    presets: (payload) => {
      if (intro === undefined) throw notReady(payload)
      return intro.presets(languageOf(payload))
    },
    needsSetup: (payload) => {
      if (intro === undefined) throw notReady(payload)
      return intro.needsSetup()
    },
    submit: (payload) => {
      if (intro === undefined) throw notReady(payload)
      const input = (payload ?? {}) as Record<string, unknown>
      const values =
        input['values'] !== null &&
        typeof input['values'] === 'object' &&
        !Array.isArray(input['values'])
          ? (input['values'] as Record<string, unknown>)
          : input
      return intro.submit(values, languageOf(input))
    },
    status: (payload) => {
      if (intro === undefined) throw notReady(payload)
      return intro.status()
    },
    preferences: (payload) => {
      if (intro === undefined) throw notReady(payload)
      return intro.preferences()
    },
    savePreferences: (payload) => {
      if (intro === undefined) throw notReady(payload)
      const input = (payload ?? {}) as Record<string, unknown>
      return intro.savePreferences({
        ...(input['language'] === 'en' || input['language'] === 'zh-CN'
          ? { language: input['language'] }
          : {}),
        ...(typeof input['updateCheck'] === 'boolean'
          ? { updateCheck: input['updateCheck'] }
          : {}),
        ...(input['sessionStorage'] === 'jsonl' || input['sessionStorage'] === 'tree'
          ? { sessionStorage: input['sessionStorage'] }
          : {}),
        ...(input['jobsOnClose'] === 'stop' || input['jobsOnClose'] === 'keep'
          ? { jobsOnClose: input['jobsOnClose'] }
          : {}),
      })
    },
  },
  onReady(runtime) {
    intro = createIntro(runtime.client('settings'))
  },
})
