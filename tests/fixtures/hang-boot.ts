import { createKernel } from '@plugagent/kernel'

const kernel = createKernel({ activateTimeoutMs: 50 })

try {
  await kernel.boot([
    {
      manifest: { name: 'hang', version: '1.0.0', provides: { 'hang-cap': '1.0.0' } },
      activate: () => new Promise<void>(() => {}),
    },
  ])
  console.log('BOOTED')
} catch {
  console.log('TIMEOUT')
}
