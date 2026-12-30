import { serve } from '../../sdk/src/index.ts'
import type { ModeListResult, ModeProfile } from './contracts/mode/types.ts'
import { pricesFrom } from './cost.ts'
import { parseEffort } from './effort-levels.ts'
import { runInteractive } from './interactive/input.ts'
import { runPipe } from './pipe.ts'
import { createRecapRequest } from './recap-request.ts'
import {
  applyModeList,
  applyModelState,
  compactLine,
  EMPTY_MODEL_STATE,
  pluginStatus,
} from './shared.ts'
import type { Clients, SharedState, Verdict } from './shared.ts'
import { initialModelSnapshot, needsInitialSetup } from './model-view.ts'
import { WorkflowSession } from './workflow-session.ts'

const runtime = await serve({
  name: 'channel-terminal',
  version: '0.0.1',
  provides: { channel: '1.0.0' },
  optionalRequires: { 'usage-calendar': '^1.0.0', ui: '^1.0.0', update: '^1.0.0', jobs: '^1.0.0' },
  requires: {
    'chat-loop': '^1.0.0',
    'chat-model': '^1.0.0',
    tool: '^1.0.0',
    policy: '^1.0.0',
    mode: '^1.0.0',
    host: '^1.0.0',
    setup: '^1.0.0',
    settings: '^1.0.0',
    market: '^1.0.0',
    'model-profiles': '^1.0.0',
    workspace: '^1.0.0',
    commands: '^1.0.0',
  },
  methods: {},
})

const loop = runtime.client('chat-loop')
const tools = runtime.client('tool')
const policy = runtime.client('policy')
const modeClient = runtime.client('mode')
const host = runtime.client('host')
const setup = runtime.client('setup')
const settings = runtime.client('settings')
const model = runtime.client('chat-model')
const market = runtime.client('market')
const modelProfiles = runtime.client('model-profiles')
const workspace = runtime.client('workspace')
const commands = runtime.client('commands')
const jobs = runtime.has('jobs') ? runtime.client('jobs') : undefined

async function handleTerminalClose(): Promise<void> {
  if (jobs === undefined) return
  try {
    const mode = (await settings.call('get', { key: 'jobs.onClose' })) as string | null
    if (mode !== 'keep') {
      await jobs.call('stopAll', {})
    }
  } catch {
    // 关闭信号期间读取配置或停止任务失败不应挂起退出
  }
}

for (const signal of ['SIGHUP', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void handleTerminalClose().finally(() => {
      process.exit(0)
    })
  })
}

async function decide(name: string, kind: string): Promise<Verdict> {
  return (await policy.call('decide', { tool: { name, kind } })) as Verdict
}

const clients: Clients = {
  loop,
  tools,
  policy,
  mode: modeClient,
  host,
  setup,
  settings,
  model,
  market,
  modelProfiles,
  workspace,
  commands,
  usageCalendar: runtime.has('usage-calendar') ? runtime.client('usage-calendar') : undefined,
  update: runtime.has('update') ? runtime.client('update') : undefined,
  jobs,
  ui: runtime.has('ui') ? runtime.client('ui') : undefined,
  decide,
  generateRecapText: createRecapRequest(settings, loop),
  close: () => runtime.close(),
  available: (capability) => runtime.available(capability),
}

const shared: SharedState = {
  clients,
  workflow: new WorkflowSession(),
  mode: 'unknown',
  modes: [],
  modeSummaries: [],
  previousModeBeforeWorkflow: '',
  effort: null,
  effortLevels: [...EMPTY_MODEL_STATE.effortLevels],
  lastAnswer: '',
  sessionInput: 0,
  sessionOutput: 0,
  modelName: '',
  modelState: EMPTY_MODEL_STATE,
  modelStateLoaded: false,
  storagePluginCount: 0,
  needsSetupHint: false,
  prices: pricesFrom(process.env, {}),
  planModeActive: false,
  startPlugins: [],
}

try {
  const active = (await modeClient.call('current', {})) as ModeProfile
  shared.mode = active.name
  shared.planModeActive = active.isPlan
} catch {
  shared.mode = String(await policy.call('getMode', {}))
  shared.planModeActive = Boolean(await policy.call('isPlanMode', {}))
}

try {
  const listed = (await modeClient.call('list', {})) as ModeListResult
  applyModeList(shared, listed)
} catch {
  shared.modes = [shared.mode]
}

const storedSettings = (await settings.call('all', {})) as Record<string, string>
shared.effort = parseEffort(process.env['XATION_EFFORT'] ?? storedSettings['model.effort'])
applyModelState(shared, initialModelSnapshot(storedSettings, process.env), false)
shared.needsSetupHint = needsInitialSetup(storedSettings, process.env)
shared.prices = pricesFrom(process.env, storedSettings)
const statuses = await pluginStatus(clients)
shared.startPlugins = statuses.map(compactLine)
shared.storagePluginCount = statuses.filter((plugin) =>
  Object.keys(plugin.provides ?? {}).some((cap) => cap.startsWith('session-')),
).length

if (process.stdin.isTTY) {
  runInteractive(shared)
} else {
  await runPipe(shared)
}
