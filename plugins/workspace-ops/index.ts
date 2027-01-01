import { serve, xationHome } from '../../sdk/src/index.ts'
import { parseWorkspaceLanguage } from './copy.ts'
import { formatSessionExport, planExport, writeExport } from './export-session.ts'
import type { ExportRecord } from './export-session.ts'
import { collectGitDiff } from './git-diff.ts'
import { initProjectMemory } from './init.ts'
import {
  clearPlanState,
  deletePlan,
  listPlans,
  loadPlanState,
  readPlan,
  savePlan,
  savePlanState,
} from './plans.ts'
import type { PlanState } from './plans.ts'
import { isTrusted, trustDirectory, trustPath } from './trust.ts'
import { createWorkspaceSwitch } from './workspace.ts'

let switchWorkspace: ReturnType<typeof createWorkspaceSwitch> | undefined

function currentDir(): string {
  return process.env['XATION_WORKSPACE'] ?? process.cwd()
}

function currentSwitcher(): ReturnType<typeof createWorkspaceSwitch> {
  if (switchWorkspace === undefined) {
    throw new Error('工作区插件还没装配完成')
  }
  return switchWorkspace
}

await serve({
  name: 'workspace-ops',
  version: '0.1.0',
  requires: {
    'loop-basic': '^0.0.1',
    'tool-hub': '^0.1.0',
    'policy-basic': '^0.0.1',
  },
  optionalRequires: {
    'job-runner': '^0.0.1',
    'mode-file': '^0.0.1',
  },
  methods: {
    current: () => {
      const workspace = currentDir()
      return { workspace, trusted: isTrusted(workspace), trustPath: trustPath() }
    },
    switch: (payload) => {
      const input = (payload ?? {}) as { path?: unknown; language?: unknown }
      return currentSwitcher()(String(input.path ?? ''), parseWorkspaceLanguage(input.language))
    },
    isTrusted: (payload) => {
      const target = String((payload as { path?: unknown } | null)?.path ?? currentDir())
      return { trusted: isTrusted(target), path: target, trustPath: trustPath() }
    },
    trust: (payload) => {
      const target = String((payload as { path?: unknown } | null)?.path ?? currentDir())
      const alreadyTrusted = isTrusted(target)
      if (!alreadyTrusted) trustDirectory(target)
      return { trusted: true, alreadyTrusted, path: target, trustPath: trustPath() }
    },
    initMemory: (payload) => {
      const input = (payload ?? {}) as { language?: unknown }
      return { message: initProjectMemory(currentDir(), parseWorkspaceLanguage(input.language)) }
    },
    diff: (payload) => {
      const input = (payload ?? {}) as { statOnly?: unknown }
      return collectGitDiff(currentDir(), { statOnly: input.statOnly === true })
    },
    exportSession: (payload) => {
      const input = (payload ?? {}) as { args?: unknown; records?: unknown }
      const args = String(input.args ?? '')
      const records = Array.isArray(input.records) ? (input.records as ExportRecord[]) : []
      const plan = planExport(args, { home: xationHome(), cwd: currentDir() })
      if (plan.explicit && plan.exists && !plan.force) {
        return { written: false, reason: 'exists', target: plan.target, count: records.length }
      }
      writeExport(plan.target, formatSessionExport(records))
      return { written: true, target: plan.target, count: records.length }
    },
    formatSession: (payload) => {
      const input = (payload ?? {}) as { records?: unknown }
      const records = Array.isArray(input.records) ? (input.records as ExportRecord[]) : []
      return { content: formatSessionExport(records), count: records.length }
    },
    plansList: () => listPlans(),
    planRead: (payload) => {
      const input = (payload ?? {}) as { name?: unknown; language?: unknown }
      return {
        content: readPlan(String(input.name ?? ''), undefined, parseWorkspaceLanguage(input.language)),
      }
    },
    planSave: (payload) => {
      const input = (payload ?? {}) as { name?: unknown; content?: unknown; language?: unknown }
      const file = savePlan(
        String(input.name ?? ''),
        String(input.content ?? ''),
        undefined,
        parseWorkspaceLanguage(input.language),
      )
      return { file }
    },
    planDelete: (payload) => {
      const input = (payload ?? {}) as { name?: unknown; language?: unknown }
      return {
        deleted: deletePlan(
          String(input.name ?? ''),
          undefined,
          parseWorkspaceLanguage(input.language),
        ),
      }
    },
    planStateLoad: () => ({ state: loadPlanState() }),
    planStateSave: (payload) => {
      savePlanState(payload as PlanState)
      return { saved: true }
    },
    planStateClear: () => {
      clearPlanState()
      return { cleared: true }
    },
  },
  onReady(runtime) {
    switchWorkspace = createWorkspaceSwitch(
      runtime.client('loop-basic'),
      runtime.client('tool-hub'),
      runtime.client('policy-basic'),
      runtime.has('job-runner') ? runtime.client('job-runner') : undefined,
      runtime.has('mode-file') ? runtime.client('mode-file') : undefined,
    )
  },
})
