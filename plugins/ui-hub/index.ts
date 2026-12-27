import { serve } from '../../sdk/src/index.ts'
import { createUiRegistry } from './registry.ts'

const registry = createUiRegistry()

await serve({
  name: 'ui-hub',
  version: '0.0.1',
  provides: { ui: '1.0.0' },
  methods: {
    registerComponent: (payload) => registry.registerComponent(payload),
    unregisterComponent: (payload) => registry.unregisterComponent(payload),
    registerVariable: (payload) => registry.registerVariable(payload),
    unregisterVariable: (payload) => registry.unregisterVariable(payload),
    snapshot: () => registry.snapshot(),
    watch: (_payload, context) => registry.watch(context.signal),
    watchOwner: (payload, context) => registry.watchOwner(payload, context.signal),
    invoke: (payload) => registry.invoke(payload),
  },
})
