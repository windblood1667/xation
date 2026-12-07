import os from 'node:os'
import path from 'node:path'

import { serve } from '../../sdk/src/index.ts'
import { createSettings } from './settings.ts'

const file = process.env['XATION_SETTINGS_FILE'] ?? path.join(os.homedir(), '.xation', 'settings.json')
const settings = createSettings(file)

await serve({
  name: 'settings-file',
  version: '0.0.1',
  provides: { settings: '1.0.0' },
  methods: {
    all: () => settings.all(),
    get: (payload) => settings.get(payload as { key: string }),
    set: (payload) => settings.set(payload as { key: string; value: string }),
  },
})
