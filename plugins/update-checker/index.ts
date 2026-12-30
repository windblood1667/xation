import { serve } from '../../sdk/src/index.ts'
import { createUpdateChecker, SETTING_UPDATE_CHECK, UpdateCheckError } from './checker.ts'

let checker: ReturnType<typeof createUpdateChecker> | undefined

function requireChecker() {
  if (checker === undefined) throw new UpdateCheckError('更新检查插件还没装配完成')
  return checker
}

await serve({
  name: 'update-checker',
  version: '0.1.0',
  provides: { update: '1.0.0' },
  requires: { settings: '^1.0.0' },
  methods: {
    check: (payload, context) => {
      const input = (payload ?? {}) as {
        currentVersion?: string
        force?: boolean
        timeoutMs?: number
      }
      return requireChecker().check(input, context.signal)
    },
    status: () => requireChecker().status(),
    setEnabled: (payload) => {
      const enabled = (payload as { enabled?: unknown } | null)?.enabled === true
      return requireChecker().setEnabled(enabled)
    },
    describe: () => requireChecker().describe(),
  },
  async onReady(runtime) {
    const settings = runtime.client('settings')
    checker = createUpdateChecker(settings)
    await settings.call('register', {
      plugin: 'update-checker',
      items: [
        {
          key: SETTING_UPDATE_CHECK,
          label: 'Update check',
          kind: 'boolean',
          default: 'true',
        },
      ],
    })
  },
})
