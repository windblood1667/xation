import path from 'node:path'

import { serve, xationHome } from '../../sdk/src/index.ts'
import { createSettings } from './settings.ts'

const file = process.env['XATION_SETTINGS_FILE'] ?? path.join(xationHome(), 'settings.json')
const schemaFile =
  process.env['XATION_SETTINGS_SCHEMA'] ?? path.join(xationHome(), 'settings-schema.json')
const settings = createSettings(file, schemaFile)

await serve({
  name: 'settings-file',
  version: '0.0.1',
  provides: { settings: '1.1.0' },
  methods: {
    all: () => settings.all(),
    get: (payload) => settings.get(payload as { key: string }),
    set: (payload) => settings.set(payload as { key: string; value: string }),
    register: (payload) =>
      settings.register(payload as { plugin: string; items: Parameters<typeof settings.register>[0]['items'] }),
    schema: () => settings.schema(),
  },
})
