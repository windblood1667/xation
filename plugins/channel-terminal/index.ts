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
  console: true,
  optionalRequires: {
    'mode-file': '^0.0.1',
    intro: '^0.0.1',
    'market-local': '^0.1.0',
    'model-registry': '^0.1.0',
    'workspace-ops': '^0.1.0',
    'command-hub': '^0.1.0',
    'usage-calendar': '^0.0.1',
    'ui-hub': '^0.0.1',
    'update-checker': '^0.1.0',
    'job-runner': '^0.0.1',
  },
  requires: {
    'loop-basic': '^0.0.1',
    'model-router': '^0.1.0',
    'tool-hub': '^0.1.0',
    'policy-basic': '^0.0.1',
    host: '^1.0.0',
    'settings-file': '^0.0.1',
  },
  methods: {},
})

const loop = runtime.client('loop-basic')
const tools = runtime.client('tool-hub')
const policy = runtime.client('policy-basic')
const modeClient = runtime.has('mode-file') ? runtime.client('mode-file') : undefined
const host = runtime.client('host')
const setup = runtime.has('intro') ? runtime.client('intro') : undefined
const settings = runtime.client('settings-file')
const model = runtime.client('model-router')
const market = runtime.has('market-local') ? runtime.client('market-local') : undefined
const modelProfiles = runtime.has('model-registry') ? runtime.client('model-registry') : undefined
const workspace = runtime.has('workspace-ops') ? runtime.client('workspace-ops') : undefined
const commands = runtime.has('command-hub') ? runtime.client('command-hub') : undefined
const jobs = runtime.has('job-runner') ? runtime.client('job-runner') : undefined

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
  update: runtime.has('update-checker') ? runtime.client('update-checker') : undefined,
  jobs,
  ui: runtime.has('ui-hub') ? runtime.client('ui-hub') : undefined,
  decide,
  generateRecapText: createRecapRequest(settings, loop),
  close: () => runtime.close(),
  available: (plugin) => runtime.available(plugin),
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

if (modeClient !== undefined) {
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
    try {
      const modes = (await policy.call('modes', {})) as unknown
      shared.modes =
        Array.isArray(modes) &&
        modes.every((item): item is string => typeof item === 'string') &&
        modes.length > 0
          ? modes
          : [shared.mode]
    } catch {
      shared.modes = [shared.mode]
    }
  }
} else {
  shared.mode = String(await policy.call('getMode', {}))
  shared.planModeActive = Boolean(await policy.call('isPlanMode', {}))
  try {
    const modes = (await policy.call('modes', {})) as unknown
    shared.modes =
      Array.isArray(modes) &&
      modes.every((item): item is string => typeof item === 'string') &&
      modes.length > 0
        ? modes
        : [shared.mode]
  } catch {
    shared.modes = [shared.mode]
  }
}

const storedSettings = (await settings.call('all', {})) as Record<string, string>
shared.initialSettings = { ...storedSettings }
shared.effort = parseEffort(process.env['XATION_EFFORT'] ?? storedSettings['model.effort'])
applyModelState(shared, initialModelSnapshot(storedSettings, process.env), false)
shared.needsSetupHint = needsInitialSetup(storedSettings, process.env)
shared.prices = pricesFrom(process.env, storedSettings)
const statuses = await pluginStatus(clients)
shared.startPlugins = statuses.map(compactLine)
try {
  const backends = (await loop.call('sessionBackends', {})) as { available?: unknown } | null
  shared.storagePluginCount = Array.isArray(backends?.available) ? backends.available.length : 0
} catch {
  // 会话后端列表不可用时按单后端处理
  shared.storagePluginCount = 0
}

if (process.stdin.isTTY) {
  runInteractive(shared)
} else {
  await runPipe(shared)
}
