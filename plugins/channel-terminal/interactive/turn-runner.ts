import fs from 'node:fs'
import path from 'node:path'

import { xationHome } from '../../../sdk/src/index.ts'
import type { ModeSetResult } from '../contracts/mode/types.ts'
import type { SessionWorked } from '../contracts/session/types.ts'
import { colorEnabled, createTheme, estimateTokens, interruptSummary } from '../../../tui/src/index.ts'
import {
  attachedNotice,
  attachmentCount,
  attachmentUsage,
  detachedAllNotice,
  detachedOneNotice,
  invalidAttachmentIndexNotice,
  noAttachmentsNotice,
} from '../attachments.ts'
import type { LoadedImage } from '../attachments.ts'
import { compactionLinePercent } from '../context-report.ts'
import { appendHistory } from '../history.ts'
import { paintInfoLine } from '../info-line.ts'
import { messageOf } from '../message.ts'
import { profileLabel } from '../model-view.ts'
import { resolveSavedProviderTarget } from '../saved-providers.ts'
import { currentWorkspacePath, needsConfig, turn } from '../shared.ts'
import { parsePlanCommand } from '../workflow-command.ts'
import { workflowCopy } from '../workflow-copy.ts'
import type { WorkflowStatus } from '../workflow-copy.ts'
import type { InteractiveContext } from './context.ts'

interface WorkspacePlanSummary {
  readonly name: string
  readonly status: WorkflowStatus
  readonly at: number
}

interface WorkspacePlanState {
  readonly name: string
  readonly status: WorkflowStatus
  readonly updatedAt: number
}

export function createTurnRunner(
  ctx: InteractiveContext,
  dialogs: {
    openAsk: (ask: {
      readonly id: string
      readonly question: string
      readonly options: readonly string[]
      readonly allowInput: boolean
    }) => void
    openApproval: (approval: {
      readonly id: string
      readonly tool: string
      readonly kind: string
      readonly args: unknown
      readonly reason: string
    }) => void
    closeAsk: () => void
    beginSetup: (retryAfter?: string | null) => Promise<void>
  },
) {
  const { shared } = ctx
  const { clients } = shared

  async function saveWorkflowPlan(
    name: string,
    content: string,
    language: 'en' | 'zh-CN',
    updatedAt: number,
  ): Promise<void> {
    if (clients.workspace === undefined) return
    await clients.workspace.call('planSave', { name, content, language })
    await clients.workspace.call('planStateSave', { name, status: 'draft', updatedAt })
  }

  async function runTurn(
    text: string,
    displayText = text,
    images: readonly LoadedImage[] = [],
  ): Promise<void> {
    if (ctx.state.compaction !== null) ctx.showCompaction(null)
    let step = 0
    let answerId = `a-${Date.now()}`
    let thinkingId = `t-${answerId}`
    const started = Date.now()
    shared.lastAnswer = ''
    let tokens = 0
    let reported = 0
    let failed = false
    let answerText = ''
    const worked: { value: SessionWorked | null } = { value: null }
    const interrupted: { value: SessionWorked | null } = { value: null }

    const shownText =
      images.length > 0 && displayText === text
        ? `${text}  [${attachmentCount(ctx.tuiConfig.language, images.length)}]`
        : displayText
    ctx.set({ type: 'block.append', kind: 'user', text: shownText })
    if (ctx.tuiConfig.scrollOnSend === 'on') {
      ctx.set({ type: 'scroll', scroll: 0 })
      ctx.renderer.scrollToBottom()
    }
    ctx.setTitleOutcome('idle')
    ctx.set({ type: 'status', status: { elapsedMs: 0, tokens: 0 } })
    ctx.set({ type: 'tasks.clear' })
    ctx.set({ type: 'busy', busy: true })

    const controller = new AbortController()
    ctx.active = controller
    const ticker = setInterval(() => {
      ctx.set({ type: 'status', status: { elapsedMs: Date.now() - started, tokens } })
    }, 1000)

    try {
      const stored = (await clients.settings.call('all', {})) as Record<string, string>
      const autocompactMode = stored['autocompact.mode']
      const autocompact =
        autocompactMode === undefined
          ? null
          : {
              mode: autocompactMode,
              percent: stored['autocompact.percent'] ?? '',
              tokens: stored['autocompact.tokens'] ?? '',
            }

      await turn(
        clients,
        text,
        shared.effort,
        (chunk) => {
          tokens += estimateTokens(chunk)
          answerText += chunk
          shared.lastAnswer = answerText
          ctx.set({ type: 'block.delta', id: answerId, kind: 'assistant', text: chunk, skipEmptyStart: true })
        },
        (chunk) => ctx.set({ type: 'block.delta', id: thinkingId, kind: 'thinking', text: chunk, skipEmptyStart: true }),
        (usage) => {
          shared.sessionInput += usage.inputTokens
          shared.sessionOutput += usage.outputTokens
          reported += usage.inputTokens + usage.outputTokens
          ctx.set({
            type: 'context.threshold',
            compactionPct: compactionLinePercent(autocompact, usage.contextWindow),
          })
          ctx.set(usage)
          if (reported > 0) {
            tokens = reported
            ctx.set({ type: 'status', status: { tokens: reported } })
          }
        },
        (name, output, question, id) => {
          ctx.set({
            type: 'block.append',
            kind: 'tool',
            ...(id !== undefined && id.length > 0 ? { id } : {}),
            title: name,
            text:
              name === 'ask' && question !== undefined
                ? ctx.copy().ask.record(question, output)
                : output,
          })
          if (name === 'config_configure' || name === 'config_rollback') {
            ctx.reloadTuiConfig()
          } else if (name === 'plugin_manage') {
            void ctx.refreshPlugins()
          }
          ctx.set({ type: 'block.end', id: answerId })
          ctx.set({ type: 'block.end', id: thinkingId })
          step += 1
          answerId = `a-${Date.now()}-${step}`
          thinkingId = `t-${answerId}`
          answerText = ''
          shared.lastAnswer = ''
        },
        (agent) => {
          if (agent.phase === 'start') {
            ctx.set({
              type: 'block.append',
              id: agent.id,
              kind: 'agent',
              title: agent.name,
              text: agent.task ?? '',
              done: false,
              agentStatus: 'running',
            })
            return
          }
          if (agent.phase === 'delta') {
            ctx.set({
              type: 'block.delta',
              id: agent.id,
              kind: 'agent',
              text: (agent.text ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, ''),
            })
            return
          }
          if (agent.phase === 'tool') {
            ctx.set({
              type: 'block.delta',
              id: agent.id,
              kind: 'agent',
              text: `\n\n▸ ${agent.tool ?? ''}\n${(agent.output ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')}`,
            })
            return
          }
          ctx.set({
            type: 'block.end',
            id: agent.id,
            agentStatus:
              agent.status === 'cancelled' || agent.status === 'failed' ? agent.status : 'done',
          })
        },
        (ask) => dialogs.openAsk(ask),
        (approval) => dialogs.openApproval(approval),
        (value) => {
          worked.value = value
        },
        (value) => {
          interrupted.value = value
        },
        ctx.showCompaction,
        autocompact,
        ctx.copy(),
        controller.signal,
        images.map((entry) => entry.image),
        (id, name, delta) => {
          ctx.set({ type: 'block.delta', id, kind: 'tool', title: name, text: delta, maxLength: 40_000 })
        },
        (items) => ctx.set({ type: 'tasks', items }),
        (note) => {
          ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().approval.steerApplied(note) })
        },
      )
      ctx.set({ type: 'block.end', id: answerId })
      ctx.set({ type: 'block.end', id: thinkingId })

      if (shared.planModeActive && !/^\/goal(?:\s|$)/.test(text)) {
        const pc = workflowCopy(ctx.tuiConfig.language)
        const savedName = await shared.workflow.complete(
          shared.lastAnswer,
          ctx.tuiConfig.language,
          saveWorkflowPlan,
        )
        if (savedName !== null) ctx.set({ type: 'block.append', kind: 'system', text: pc.saved(savedName) })
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        failed = true
        const message = messageOf(error)
        if (needsConfig(message)) {
          ctx.retryImages = [...images]
          await dialogs.beginSetup(text)
          return
        }
        ctx.setError(ctx.copy().view.failed(message))
      }
      // 用户中断不是失败；结束节点在 finally 统一补上
    } finally {
      clearInterval(ticker)
      if (ctx.state.compaction?.phase === 'running') {
        ctx.showCompaction({ phase: controller.signal.aborted ? 'interrupted' : 'failed' })
      }
      if (ctx.askData !== null) dialogs.closeAsk()
      ctx.active = null
      ctx.setTitleOutcome(failed ? 'error' : controller.signal.aborted ? 'idle' : 'done')
      ctx.set({ type: 'status', status: { elapsedMs: 0, tokens: 0 } })
      ctx.set({ type: 'busy', busy: false })
      ctx.set({ type: 'tasks.clear' })
      if (ctx.state.setup === null && !failed) ctx.hooks.scheduleIdleRecap()
      if (ctx.tuiConfig.notify === 'on') process.stdout.write('\x07')
      const completedWork = worked.value
      if (!failed && completedWork !== null && !controller.signal.aborted && interrupted.value === null) {
        ctx.set({
          type: 'block.append',
          kind: 'worked',
          text: ctx.formatWorked({ ...completedWork, tokens: reported || completedWork.tokens }),
        })
      } else if (!failed) {
        const interruptedWork =
          interrupted.value ??
          (controller.signal.aborted
            ? { durationMs: Math.max(0, Date.now() - started), tokens }
            : null)
        if (interruptedWork !== null) {
          ctx.set({
            type: 'block.append',
            kind: 'interrupted',
            sealLive: true,
            text: interruptSummary(interruptedWork.durationMs, reported || interruptedWork.tokens),
          })
        }
      }
      void ctx.refreshPlugins()
    }
  }

  async function handleAutocompact(arg: string): Promise<void> {
    const c = ctx.copy().autocompact
    const stored = (await clients.settings.call('all', {})) as Record<string, string>
    const window = await ctx.modelContextWindow()

    if (arg.length === 0) {
      const autoMode = stored['autocompact.mode'] ?? 'percent'
      if (autoMode === 'percent') {
        const percent = Number(stored['autocompact.percent'] ?? '80')
        ctx.set({
          type: 'block.append', kind: 'system',
          text: window > 0 ? c.context(percent, window) : c.noWindow(percent),
        })
      } else if (autoMode === 'tokens') {
        ctx.set({ type: 'block.append', kind: 'system', text: c.tokens(stored['autocompact.tokens'] ?? '100000') })
      } else {
        ctx.set({ type: 'block.append', kind: 'system', text: c.off })
      }
      return
    }

    const normalized = arg.trim().toLowerCase()
    if (normalized === 'off') {
      await clients.settings.call('set', { key: 'autocompact.mode', value: 'off' })
      ctx.set({ type: 'context.threshold', compactionPct: null })
      ctx.set({ type: 'block.append', kind: 'system', text: c.disabled })
      return
    }

    const percentMatch = /^(\d+)%$/.exec(normalized) ?? /^percent\s+(\d+)$/.exec(normalized)
    if (percentMatch !== null) {
      const percent = Number(percentMatch[1])
      if (!Number.isFinite(percent) || percent <= 0 || percent >= 100) {
        ctx.setError(c.percentRange)
        return
      }
      if (window <= 0) {
        ctx.set({ type: 'block.append', kind: 'system', text: c.noPercentWindow })
        return
      }
      await clients.settings.call('set', { key: 'autocompact.mode', value: 'percent' })
      await clients.settings.call('set', { key: 'autocompact.percent', value: String(percent) })
      ctx.set({ type: 'context.threshold', compactionPct: percent })
      ctx.set({ type: 'block.append', kind: 'system', text: c.percentSet(percent) })
      return
    }

    const tokenMatch = /^(\d+)$/.exec(normalized) ?? /^tokens?\s+(\d+)$/.exec(normalized)
    if (tokenMatch !== null) {
      const tokens = Number(tokenMatch[1])
      if (!Number.isFinite(tokens) || tokens <= 0) {
        ctx.setError(c.tokenPositive)
        return
      }
      await clients.settings.call('set', { key: 'autocompact.mode', value: 'tokens' })
      await clients.settings.call('set', { key: 'autocompact.tokens', value: String(tokens) })
      ctx.set({
        type: 'context.threshold',
        compactionPct: window > 0 ? (tokens / window) * 100 : null,
      })
      ctx.set({ type: 'block.append', kind: 'system', text: c.tokenSet(tokens) })
      return
    }

    ctx.set({ type: 'block.append', kind: 'system', text: c.usage })
  }

  async function doctorReport(): Promise<string[]> {
    const c = ctx.copy().doctor
    const lines: string[] = []
    const stored = (await clients.settings.call('all', {})) as Record<string, string>

    try {
      const plugins = (await clients.host.call('status', {})) as Array<{
        name: string
        state: string
      }>
      const active = plugins.filter((plugin) => plugin.state === 'active').length
      const standby = plugins.filter((plugin) => plugin.state === 'standby').length
      const failed = plugins.filter(
        (plugin) => plugin.state !== 'active' && plugin.state !== 'standby',
      )
      lines.push(
        failed.length === 0
          ? c.pluginsActive(active, standby)
          : c.pluginsFailed(
              failed
                .map((plugin) => `${plugin.name} ${plugin.state}`)
                .join(ctx.copy().common.listSeparator),
            ),
      )
    } catch (error) {
      lines.push(c.pluginsUnavailable(messageOf(error)))
    }

    const activeProfile = shared.modelState.active
    const configuredModel =
      activeProfile.provider.length > 0 ? profileLabel(activeProfile) : activeProfile.model
    if (
      activeProfile.baseUrl.length > 0 &&
      activeProfile.model.length > 0 &&
      activeProfile.apiKey.length > 0
    ) {
      lines.push(c.modelConfigured(configuredModel, activeProfile.baseUrl))
    } else {
      lines.push(c.modelIncomplete)
    }
    lines.push(activeProfile.verified ? c.modelVerified : c.modelUnverified)

    const cwd = currentWorkspacePath()
    if (clients.workspace !== undefined) {
      const trustInfo = (await clients.workspace.call('isTrusted', { path: cwd })) as {
        trusted?: boolean
      }
      lines.push(trustInfo.trusted === true ? c.directoryTrusted : c.directoryUntrusted)
    }

    const home = xationHome()
    const hooks = [path.join(home, 'hooks.json'), path.join(cwd, '.xation', 'hooks.json')]
    lines.push(hooks.some((file) => fs.existsSync(file)) ? c.hooksPresent : c.hooksMissing)
    const mcp = path.join(home, 'mcp.json')
    lines.push(fs.existsSync(mcp) ? c.mcpPresent : c.mcpMissing)

    const sessions = process.env['XATION_SESSION_DIR'] ?? path.join(home, 'sessions')
    lines.push(
      fs.existsSync(sessions) ? c.sessionDirectory(sessions) : c.sessionDirectoryMissing(sessions),
    )

    const recapProvider = (stored['recap.provider'] ?? 'current').trim() || 'current'
    if (recapProvider === 'current') {
      lines.push(c.recapCurrent)
    } else if (recapProvider === 'endpoint') {
      const recapBase = stored['recap.baseUrl'] ?? ''
      const recapModel = stored['recap.model'] ?? ''
      lines.push(
        recapBase.length > 0 && recapModel.length > 0
          ? c.recapEndpoint(recapModel, recapBase)
          : c.recapIncomplete,
      )
    } else {
      const target = resolveSavedProviderTarget(recapProvider, stored['recap.model'], stored)
      const zh = ctx.tuiConfig.language === 'zh-CN'
      lines.push(
        target !== null
          ? (zh ? `✓ 回顾模型：${target}` : `✓ Recap model: ${target}`)
          : c.recapIncomplete,
      )
    }

    const zh = ctx.tuiConfig.language === 'zh-CN'
    const sbMode =
      process.env['XATION_SANDBOX'] === 'off' || process.env['XATION_SANDBOX'] === 'require'
        ? process.env['XATION_SANDBOX']
        : 'preferred'
    let sbLine: string
    if (sbMode === 'off') {
      sbLine = zh
        ? '沙箱：已关闭（写入=否 · 网络=否 · 进程树=否）'
        : 'Sandbox: off (write=no · network=no · processTree=no)'
    } else if (process.platform === 'darwin' && fs.existsSync('/usr/bin/sandbox-exec')) {
      sbLine = zh
        ? `沙箱：sandbox-exec [${sbMode}]（写入隔离=是 · 网络阻断=是 · 进程树=是）`
        : `Sandbox: sandbox-exec [${sbMode}] (write=yes · network=yes · processTree=yes)`
    } else if (process.platform === 'linux' && fs.existsSync('/usr/bin/bwrap')) {
      sbLine = zh
        ? `沙箱：bubblewrap [${sbMode}]（写入隔离=是 · 网络阻断=是 · 进程树=是）`
        : `Sandbox: bubblewrap [${sbMode}] (write=yes · network=yes · processTree=yes)`
    } else if (
      process.platform === 'win32' &&
      [
        process.env['XATION_WIN_SANDBOX'] ?? '',
        path.join(home, 'runtime', 'xation-win-sandbox.exe'),
        path.join(path.dirname(process.execPath), 'xation-win-sandbox.exe'),
      ].some((candidate) => candidate.length > 0 && fs.existsSync(candidate))
    ) {
      sbLine = zh
        ? `沙箱：xation-win-sandbox（AppContainer） [${sbMode}]（写入隔离=是 · 网络阻断=是 · 进程树=是）`
        : `Sandbox: xation-win-sandbox (AppContainer) [${sbMode}] (write=yes · network=yes · processTree=yes)`
    } else {
      sbLine = zh
        ? `⚠ 沙箱：${process.platform} 未检测到可用工具 [${sbMode}]（将无隔离直接执行：写入=否 · 网络=否 · 进程树=否）`
        : `⚠ Sandbox: unavailable on ${process.platform} [${sbMode}] (commands run UNSANDBOXED: write=no · network=no · processTree=no)`
    }
    lines.push(sbLine)

    const autoMode = stored['autocompact.mode'] ?? 'percent'
    if (autoMode === 'off') {
      lines.push(c.autoOff)
    } else if (autoMode === 'tokens') {
      lines.push(c.autoTokens(stored['autocompact.tokens'] ?? '100000'))
    } else {
      const window = await ctx.modelContextWindow()
      const percent = stored['autocompact.percent'] ?? '80'
      lines.push(window > 0 ? c.autoContext(percent, window) : c.autoNoWindow(percent))
    }

    const runtimePath = process.execPath
    lines.push(
      fs.existsSync(runtimePath) ? c.runtimePresent(runtimePath) : c.runtimeMissing(runtimePath),
    )
    const theme = createTheme(colorEnabled(), ctx.colors())
    return lines.map((line) => paintInfoLine(line, theme))
  }

  async function readPlan(name: string): Promise<string | null> {
    if (clients.workspace === undefined) return null
    const res = (await clients.workspace.call('planRead', {
      name,
      language: ctx.tuiConfig.language,
    })) as { content: string | null }
    return res.content
  }

  async function loadPlanState(): Promise<WorkspacePlanState | null> {
    if (clients.workspace === undefined) return null
    const res = (await clients.workspace.call('planStateLoad', {})) as {
      state: WorkspacePlanState | null
    }
    return res.state
  }

  async function listPlans(): Promise<WorkspacePlanSummary[]> {
    if (clients.workspace === undefined) return []
    return (await clients.workspace.call('plansList', {})) as WorkspacePlanSummary[]
  }

  async function selectedPlan(raw: string): Promise<string | null> {
    const explicit = raw.trim()
    if (explicit.length > 0) return explicit
    const saved = await loadPlanState()
    if (saved !== null && (await readPlan(saved.name)) !== null) return saved.name
    const plans = await listPlans()
    return plans[0]?.name ?? null
  }

  async function enterWorkflowMode(): Promise<void> {
    const workflowMode = shared.modeSummaries.find((entry) => entry.isPlan)
    if (workflowMode !== undefined && clients.mode !== undefined) {
      if (!shared.planModeActive) shared.previousModeBeforeWorkflow = shared.mode
      const switched = (await clients.mode.call('set', {
        name: workflowMode.name,
      })) as ModeSetResult
      shared.mode = switched.mode.name
    } else {
      const info = (await clients.policy.call('enterPlan', {})) as { mode?: unknown } | null
      shared.mode =
        info !== null && typeof info.mode === 'string'
          ? info.mode
          : String(await clients.policy.call('getMode', {}))
    }
    shared.planModeActive = true
    shared.workflow.begin()
    ctx.set({ type: 'status', status: { mode: shared.mode } })
  }

  async function beginWorkflowExecution(): Promise<void> {
    const info = (await clients.policy.call('beginPlanExecution', {})) as { mode?: unknown } | null
    const nextPolicy =
      info !== null && typeof info.mode === 'string'
        ? info.mode
        : String(await clients.policy.call('getMode', {}))
    const matched = shared.modeSummaries.find((entry) => entry.policy === nextPolicy)
    if (matched !== undefined && clients.mode !== undefined) {
      const switched = (await clients.mode.call('set', { name: matched.name })) as ModeSetResult
      shared.mode = switched.mode.name
    } else {
      shared.mode = nextPolicy
    }
    shared.planModeActive = false
    shared.workflow.stop()
    ctx.set({ type: 'status', status: { mode: shared.mode } })
  }

  async function stopWorkflowMode(): Promise<void> {
    if (
      clients.mode !== undefined &&
      shared.previousModeBeforeWorkflow.length > 0 &&
      shared.modeSummaries.some((entry) => entry.name === shared.previousModeBeforeWorkflow)
    ) {
      const switched = (await clients.mode.call('set', {
        name: shared.previousModeBeforeWorkflow,
      })) as ModeSetResult
      shared.mode = switched.mode.name
      shared.previousModeBeforeWorkflow = ''
    } else {
      const info = (await clients.policy.call('leavePlan', {})) as { mode?: unknown } | null
      shared.mode =
        info !== null && typeof info.mode === 'string'
          ? info.mode
          : String(await clients.policy.call('getMode', {}))
    }
    shared.planModeActive = false
    shared.workflow.stop()
    ctx.set({ type: 'status', status: { mode: shared.mode } })
  }

  async function handlePlanCommand(rest: string): Promise<void> {
    const pc = workflowCopy(ctx.tuiConfig.language)
    const request = parsePlanCommand(rest)

    if (request.kind === 'enter') {
      await enterWorkflowMode()
      ctx.set({ type: 'block.append', kind: 'system', text: pc.enter })
      return
    }

    if (
      ctx.active !== null &&
      (request.kind === 'task' ||
        request.kind === 'new' ||
        request.kind === 'approve' ||
        request.kind === 'resume' ||
        request.kind === 'stop')
    ) {
      ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().view.busy })
      return
    }

    if (request.kind === 'task') {
      await enterWorkflowMode()
      shared.workflow.ensureName()
      await runTurn(request.value)
      return
    }

    if (request.kind === 'new') {
      await enterWorkflowMode()
      shared.workflow.ensureName()
      if (request.value.length > 0) await runTurn(request.value)
      else ctx.set({ type: 'block.append', kind: 'system', text: pc.enter })
      return
    }

    if (request.kind === 'list') {
      const plans = await listPlans()
      if (plans.length === 0) {
        ctx.set({ type: 'block.append', kind: 'system', text: ctx.copy().command.outlineNoPlans })
        return
      }
      ctx.set({
        type: 'block.append', kind: 'system',
        text: plans
          .map((entry) => pc.listEntry(entry.name, entry.status, new Date(entry.at).toISOString()))
          .join('\n'),
      })
      return
    }

    if (request.kind === 'status') {
      const saved = await loadPlanState()
      if (saved === null || (await readPlan(saved.name)) === null) {
        await clients.workspace?.call('planStateClear', {})
        ctx.set({ type: 'block.append', kind: 'system', text: pc.noActive })
        return
      }
      ctx.set({ type: 'block.append', kind: 'system', text: pc.status(saved.name, saved.status, shared.mode) })
      return
    }

    if (request.kind === 'show') {
      const name = await selectedPlan(request.value)
      if (name === null) {
        ctx.set({ type: 'block.append', kind: 'system', text: pc.noActive })
        return
      }
      const body = await readPlan(name)
      if (body === null) {
        ctx.setError(pc.noPlan(name))
        return
      }
      ctx.set({ type: 'block.append', kind: 'system', text: body })
      return
    }

    if (request.kind === 'approve' || request.kind === 'resume') {
      const name = await selectedPlan(request.value)
      if (name === null) {
        ctx.set({ type: 'block.append', kind: 'system', text: pc.noActive })
        return
      }
      const body = await readPlan(name)
      if (body === null) {
        ctx.setError(pc.noPlan(name))
        return
      }
      shared.workflow.activate(name)
      await beginWorkflowExecution()
      await clients.workspace?.call('planStateSave', {
        name,
        status: 'active',
        updatedAt: Date.now(),
      })
      ctx.set({
        type: 'block.append', kind: 'system',
        text: request.kind === 'approve' ? pc.approved(name) : pc.resumed(name),
      })
      await runTurn(
        pc.executionPrompt(name, body, request.kind === 'resume'),
        pc.executionLabel(name),
      )
      return
    }

    if (request.kind === 'stop') {
      await stopWorkflowMode()
      ctx.set({ type: 'block.append', kind: 'system', text: pc.stopped(shared.mode) })
      return
    }

    if (request.kind === 'done') {
      const name = await selectedPlan(request.value)
      if (name === null) {
        ctx.set({ type: 'block.append', kind: 'system', text: pc.noActive })
        return
      }
      if ((await readPlan(name)) === null) {
        ctx.setError(pc.noPlan(name))
        return
      }
      await clients.workspace?.call('planStateSave', {
        name,
        status: 'done',
        updatedAt: Date.now(),
      })
      ctx.renderer.notify(pc.done(name), 'tree')
      return
    }

    if (request.kind === 'delete') {
      if (request.value.length === 0) {
        ctx.set({ type: 'block.append', kind: 'system', text: pc.deleteUsage })
        return
      }
      if (clients.workspace === undefined) {
        ctx.setError(pc.noPlan(request.value))
        return
      }
      const res = (await clients.workspace.call('planDelete', {
        name: request.value,
        language: ctx.tuiConfig.language,
      })) as { deleted: boolean }
      if (!res.deleted) {
        ctx.setError(pc.noPlan(request.value))
        return
      }
      ctx.renderer.notify(pc.deleted(request.value), 'tree')
    }
  }

  function handleAttach(rest: string): void {
    const language = ctx.tuiConfig.language
    if (rest.trim().length === 0) {
      ctx.set({ type: 'block.append', kind: 'system', text: attachmentUsage(language) })
      return
    }
    try {
      const loaded = ctx.attachments.add(rest, currentWorkspacePath(), language)
      ctx.renderer.notify(attachedNotice(language, loaded), 'input')
    } catch (error) {
      ctx.setError(messageOf(error))
    }
  }

  function handleDetach(rest: string): void {
    const language = ctx.tuiConfig.language
    if (ctx.attachments.count === 0) {
      ctx.renderer.notify(noAttachmentsNotice(language), 'input')
      return
    }
    const arg = rest.trim()
    if (arg.length === 0 || arg.toLowerCase() === 'all') {
      const removed = ctx.attachments.clear()
      ctx.renderer.notify(detachedAllNotice(language, removed.length), 'input')
      return
    }
    const index = Number(arg)
    const removed = ctx.attachments.remove(index)
    if (removed === null) {
      ctx.setError(invalidAttachmentIndexNotice(language, arg))
      return
    }
    ctx.renderer.notify(
      detachedOneNotice(language, removed.image.name ?? removed.image.mimeType),
      'input',
    )
  }

  async function sendTurnWithImages(text: string): Promise<void> {
    const images = ctx.attachments.take()
    appendHistory(text)
    await runTurn(text, text, images)
  }

  ctx.hooks.runTurn = runTurn

  return {
    runTurn,
    handleAutocompact,
    doctorReport,
    handlePlanCommand,
    handleAttach,
    handleDetach,
    sendTurnWithImages,
  }
}
