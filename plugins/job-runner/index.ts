import { serve } from '../../sdk/src/index.ts'
import { createJobs } from './jobs.ts'

const jobs = createJobs(process.env['XATION_WORKSPACE'] ?? process.cwd())

await serve({
  name: 'job-runner',
  version: '0.0.1',
  provides: { jobs: '1.0.0' },
  methods: {
    start: (payload) => jobs.start(String((payload as { command?: unknown }).command ?? '')),
    list: () => jobs.list(),
    logs: (payload) => jobs.logs(String((payload as { id?: unknown }).id ?? '')),
    stop: (payload) => jobs.stop(String((payload as { id?: unknown }).id ?? '')),
    setWorkspace: (payload) =>
      jobs.setWorkspace(String((payload as { path?: unknown }).path ?? '')),
    currentWorkspace: () => ({ workspace: jobs.currentWorkspace() }),
  },
})
