import { serve } from '../../sdk/src/index.ts'
import { createIntro } from './intro.ts'

let intro: ReturnType<typeof createIntro> | undefined

const runtime = await serve({
  name: 'intro',
  version: '0.0.1',
  provides: { setup: '1.0.0' },
  requires: { settings: '^1.0.0' },
  methods: {
    fields: () => {
      if (intro === undefined) throw new Error('引导还没装配完成。下一步：确认宿主已启动')
      return intro.fields()
    },
    presets: () => {
      if (intro === undefined) throw new Error('引导还没装配完成。下一步：确认宿主已启动')
      return intro.presets()
    },
    needsSetup: () => {
      if (intro === undefined) throw new Error('引导还没装配完成。下一步：确认宿主已启动')
      return intro.needsSetup()
    },
    submit: (payload) => {
      if (intro === undefined) throw new Error('引导还没装配完成。下一步：确认宿主已启动')
      return intro.submit(payload as Record<string, unknown>)
    },
    status: () => {
      if (intro === undefined) throw new Error('引导还没装配完成。下一步：确认宿主已启动')
      return intro.status()
    },
  },
})

intro = createIntro(runtime.client('settings'))
