import { serve } from '../../sdk/src/index.ts'
import type { Client } from '../../sdk/src/index.ts'
import { createJobs } from './jobs.ts'
import type { UiActionRequest } from './contracts/ui/types.ts'

let ui: Client | null = null

function reportUiError(error: unknown): void {
  process.stderr.write(`job-runner UI: ${error instanceof Error ? error.message : String(error)}\n`)
}

const jobs = createJobs(
  process.env['XATION_WORKSPACE'] ?? process.cwd(),
  () => { void publishUi().catch(reportUiError) },
)

const runtime = await serve({
  name: 'job-runner',
  version: '0.0.1',
  optionalRequires: { 'ui-hub': '^0.0.1', 'settings-file': '^0.0.1' },
  methods: {
    start: (payload) => {
      const input = (payload ?? {}) as { command?: unknown; detached?: unknown }
      return jobs.start(String(input.command ?? ''), {
        ...(typeof input.detached === 'boolean' ? { detached: input.detached } : {}),
      })
    },
    list: () => jobs.list(),
    logs: (payload) => jobs.logs(String((payload as { id?: unknown }).id ?? '')),
    stop: (payload) => jobs.stop(String((payload as { id?: unknown }).id ?? '')),
    stopAll: () => jobs.stopAll(),
    setRetention: (payload) =>
      jobs.setRetention((payload as { retention?: string | number | null } | null)?.retention),
    setWorkspace: (payload) =>
      jobs.setWorkspace(String((payload as { path?: unknown }).path ?? '')),
    currentWorkspace: () => ({ workspace: jobs.currentWorkspace() }),
  },
})

if (runtime.has('settings-file')) {
  const settings = runtime.client('settings-file')
  void (async () => {
    try {
      await settings.call('register', {
        plugin: 'job-runner',
        items: [
          {
            key: 'jobs.onClose',
            label: 'Jobs on terminal close',
            kind: 'choice',
            values: ['stop', 'keep'],
            default: 'stop',
          },
          {
            key: 'jobs.retention',
            label: 'Job history retention',
            kind: 'text',
            default: '50',
          },
        ],
      })
      const savedRetention = (await settings.call('get', { key: 'jobs.retention' })) as string | null
      if (savedRetention !== null) jobs.setRetention(savedRetention)
    } catch (error) {
      reportUiError(error)
    }
  })()
}

ui = runtime.has('ui-hub') ? runtime.client('ui-hub') : null
const UI_OWNER = 'job-runner'
const UI_COMPONENT = 'job-runner.jobs'

async function publishUi(): Promise<void> {
  if (ui === null) return
  const all = jobs.list()
  const running = all.filter((job) => job.status === 'running').length
  const body =
    all.length === 0
      ? 'No jobs in this workspace'
      : all.slice(-3).map((job) => `${job.id}  ${job.status}  ${job.command.slice(0, 48)}`).join('\n')
  await ui.call('registerComponent', {
    owner: UI_OWNER,
    component: {
      id: UI_COMPONENT,
      title: 'Background jobs',
      body,
      actions: running > 0 ? [{ id: 'stop-latest', label: 'Stop latest' }] : [],
    },
  })
  await ui.call('registerVariable', {
    owner: UI_OWNER,
    variable: { id: 'job-runner.running', value: String(running) },
  })
}

if (ui !== null) {
  void publishUi().catch(reportUiError)
  void (async () => {
    try {
      for await (const value of ui.stream(
        'watchOwner',
        { owner: UI_OWNER },
        { timeoutMs: 2_000_000_000 },
      )) {
        const request = value as UiActionRequest
        if (request.componentId !== UI_COMPONENT || request.actionId !== 'stop-latest') continue
        const latest = jobs.list().find((job) => job.status === 'running')
        if (latest !== undefined) jobs.stop(latest.id)
        else await publishUi()
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      reportUiError(error)
    }
  })()
}
