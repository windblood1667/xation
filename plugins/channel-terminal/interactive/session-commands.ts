import { messageOf } from '../message.ts'
import type { InteractiveContext } from './context.ts'
import type { createDialogs } from './dialogs.ts'

type Dialogs = ReturnType<typeof createDialogs>

interface ScopedRules {
  readonly scope: 'global' | 'project'
  readonly file: string
  readonly trusted: boolean
  readonly rules: {
    readonly allow: readonly string[]
    readonly ask: readonly string[]
    readonly deny: readonly string[]
  }
  readonly warnings: readonly string[]
}

interface TreeNode {
  readonly id: string
  readonly parentId: string | null
  readonly record: { readonly role: string; readonly content: string; readonly at: number }
}

interface SessionTreeResult {
  readonly id: string
  readonly activeLeaf: string | null
  readonly nodes: readonly TreeNode[]
}

function formatRuleScope(info: ScopedRules, zh: boolean): string {
  const title =
    info.scope === 'global'
      ? zh ? '全局' : 'Global'
      : zh
        ? `项目${info.trusted ? '' : '（未信任）'}`
        : `Project${info.trusted ? '' : ' (untrusted)'}`
  const empty = zh ? '（无）' : '(none)'
  return [
    `${title} (${info.file})`,
    `  allow: ${info.rules.allow.join(', ') || empty}`,
    `  ask:   ${info.rules.ask.join(', ') || empty}`,
    `  deny:  ${info.rules.deny.join(', ') || empty}`,
  ].join('\n')
}

export function createSessionCommands(ctx: InteractiveContext, dialogs: Dialogs) {
  const { clients } = ctx.shared

  async function handlePermissionsCommand(rest: string): Promise<void> {
    const zh = ctx.tuiConfig.language === 'zh-CN'
    const parts = rest.trim().split(/\s+/).filter((item) => item.length > 0)

    if (parts.length >= 4 && (parts[0] === 'add' || parts[0] === 'remove')) {
      const action = parts[0]
      const scope = parts[1] === 'project' ? 'project' : parts[1] === 'global' ? 'global' : null
      const bucket = parts[2] === 'allow' || parts[2] === 'ask' || parts[2] === 'deny' ? parts[2] : null
      const pattern = parts.slice(3).join(' ').trim()
      if (scope === null || bucket === null || pattern.length === 0) {
        ctx.setError(
          zh
            ? '用法：/permissions add|remove <global|project> <allow|ask|deny> <规则>'
            : 'Usage: /permissions add|remove <global|project> <allow|ask|deny> <pattern>',
        )
        return
      }
      try {
        await clients.policy.call(
          action === 'add' ? 'addPermissionRule' : 'removePermissionRule',
          { scope, bucket, pattern },
        )
        ctx.set({
          type: 'block.append', kind: 'system',
          text: zh
            ? `已${action === 'add' ? '添加' : '移除'}规则：[${scope}/${bucket}] ${pattern}`
            : `${action === 'add' ? 'Added' : 'Removed'} rule: [${scope}/${bucket}] ${pattern}`,
        })
      } catch (error) {
        ctx.setError(messageOf(error))
      }
      return
    }

    let scoped: { readonly global: ScopedRules; readonly project: ScopedRules }
    try {
      scoped = (await clients.policy.call('permissionsByScope', {})) as {
        global: ScopedRules
        project: ScopedRules
      }
    } catch (error) {
      ctx.setError(messageOf(error))
      return
    }

    const summary = [
      formatRuleScope(scoped.global, zh),
      '',
      formatRuleScope(scoped.project, zh),
    ].join('\n')

    const addLabel = zh ? '添加规则' : 'Add rule'
    const removeLabel = zh ? '删除规则' : 'Remove rule'
    const closeLabel = zh ? '关闭' : 'Close'
    const choice = await dialogs.chooseOption(summary, [addLabel, removeLabel, closeLabel])
    if (choice === null || choice === closeLabel) return

    const globalLabel = zh ? '全局 (~/.xation/permissions.json)' : 'Global (~/.xation/permissions.json)'
    const projectLabel = zh ? '项目 (.xation/permissions.json)' : 'Project (.xation/permissions.json)'
    const pickedScope = await dialogs.chooseOption(
      zh ? '选择作用域' : 'Choose scope',
      [globalLabel, projectLabel],
    )
    if (pickedScope === null) return
    const scope: 'global' | 'project' = pickedScope === projectLabel ? 'project' : 'global'

    const pickedBucket = await dialogs.chooseOption(
      zh ? '选择规则分组' : 'Choose rule bucket',
      ['allow', 'ask', 'deny'],
    )
    if (pickedBucket !== 'allow' && pickedBucket !== 'ask' && pickedBucket !== 'deny') return

    if (choice === addLabel) {
      const pattern = await dialogs.promptText(
        zh
          ? '输入规则（如 shell:git status* 或 edit）'
          : 'Enter pattern (e.g. shell:git status* or edit)',
      )
      if (pattern === null || pattern.trim().length === 0) return
      try {
        await clients.policy.call('addPermissionRule', { scope, bucket: pickedBucket, pattern: pattern.trim() })
        ctx.set({
          type: 'block.append', kind: 'system',
          text: zh
            ? `已添加规则：[${scope}/${pickedBucket}] ${pattern.trim()}`
            : `Added rule: [${scope}/${pickedBucket}] ${pattern.trim()}`,
        })
      } catch (error) {
        ctx.setError(messageOf(error))
      }
      return
    }

    const existing = scoped[scope].rules[pickedBucket]
    if (existing.length === 0) {
      ctx.set({ type: 'block.append', kind: 'system', text: zh ? '该分组下没有可删除的规则' : 'No rules to remove in this bucket' })
      return
    }
    const target = await dialogs.chooseOption(
      zh ? '选择要删除的规则' : 'Choose rule to remove',
      [...existing],
    )
    if (target === null) return
    try {
      await clients.policy.call('removePermissionRule', { scope, bucket: pickedBucket, pattern: target })
      ctx.set({
        type: 'block.append', kind: 'system',
        text: zh
          ? `已移除规则：[${scope}/${pickedBucket}] ${target}`
          : `Removed rule: [${scope}/${pickedBucket}] ${target}`,
      })
    } catch (error) {
      ctx.setError(messageOf(error))
    }
  }

  async function handleRenameCommand(rest: string): Promise<void> {
    const zh = ctx.tuiConfig.language === 'zh-CN'
    let title = rest.trim()
    if (title.length === 0) {
      const input = await dialogs.promptText(zh ? '输入新的会话标题（留空清除）' : 'Enter new session title (empty to clear)')
      if (input === null) return
      title = input.trim()
    }
    try {
      const result = (await clients.loop.call('renameSession', { title })) as {
        id: string
        title: string | null
      }
      ctx.set({
        type: 'block.append', kind: 'system',
        text: result.title === null
          ? (zh ? `已清除会话 ${result.id} 的标题` : `Cleared title for session ${result.id}`)
          : (zh ? `已将当前会话重命名为：${result.title}` : `Renamed session to: ${result.title}`),
      })
    } catch (error) {
      ctx.setError(messageOf(error))
    }
  }

  async function handleSearchCommand(rest: string): Promise<void> {
    const zh = ctx.tuiConfig.language === 'zh-CN'
    let query = rest.trim()
    if (query.length === 0) {
      const input = await dialogs.promptText(zh ? '输入搜索关键词' : 'Enter search keyword')
      if (input === null || input.trim().length === 0) return
      query = input.trim()
    }
    try {
      const hits = (await clients.loop.call('searchSessions', { query })) as readonly {
        id: string
        storage: string
        title?: string
        snippet: string
        matches: number
      }[]
      if (hits.length === 0) {
        ctx.set({
          type: 'block.append', kind: 'system',
          text: zh ? `没有找到包含“${query}”的会话` : `No sessions matched "${query}"`,
        })
        return
      }
      const lines = hits.map((hit) => {
        const label = hit.title ? `${hit.title} (${hit.id})` : hit.id
        return `- [${hit.storage}] ${label} (${hit.matches}): ${hit.snippet}`
      })
      ctx.set({ type: 'block.append', kind: 'system', text: lines.join('\n') })
    } catch (error) {
      ctx.setError(messageOf(error))
    }
  }

  async function handleTreeCommand(): Promise<void> {
    const zh = ctx.tuiConfig.language === 'zh-CN'
    try {
      const info = (await clients.loop.call('sessionInfo', {})) as { id?: string; storage?: string }
      const sessionId = info.id ?? ''
      if (info.storage !== 'tree') {
        const convertYes = zh ? '转换为树形存储并打开 /tree' : 'Convert to tree storage and open /tree'
        const cancelLabel = zh ? '取消' : 'Cancel'
        const answer = await dialogs.chooseOption(
          zh
            ? `当前会话为 ${info.storage ?? 'jsonl'} 线性存储，需要转为树形存储才能使用 /tree。`
            : `Current session uses ${info.storage ?? 'jsonl'} linear storage. Convert to tree storage to use /tree?`,
          [convertYes, cancelLabel],
        )
        if (answer !== convertYes) return
        await clients.loop.call('convertSession', { sessionId, storage: 'tree' })
      }

      const tree = (await clients.loop.call('sessionTree', { sessionId })) as SessionTreeResult | null
      if (tree === null || tree.nodes.length === 0) {
        ctx.set({ type: 'block.append', kind: 'system', text: zh ? '当前会话还没有树节点' : 'No tree nodes in current session yet' })
        return
      }

      const children = new Map<string, TreeNode[]>()
      const roots: TreeNode[] = []
      for (const node of tree.nodes) {
        if (node.parentId === null) roots.push(node)
        else {
          const list = children.get(node.parentId) ?? []
          list.push(node)
          children.set(node.parentId, list)
        }
      }

      const ordered: { readonly node: TreeNode; readonly label: string }[] = []
      const visit = (node: TreeNode, depth: number) => {
        const indent = '  '.repeat(Math.min(depth, 6))
        const active = node.id === tree.activeLeaf ? (zh ? ' *' : ' *') : ''
        const snippet = node.record.content.replace(/\s+/g, ' ').trim().slice(0, 48)
        ordered.push({
          node,
          label: `${indent}${node.id} [${node.record.role}]${active}: ${snippet}`,
        })
        for (const child of children.get(node.id) ?? []) visit(child, depth + 1)
      }
      for (const root of roots) visit(root, 0)

      const picked = await dialogs.chooseOption(
        zh ? '选择要切换的分支节点（* 为当前位置）' : 'Choose a branch node to checkout (* = current)',
        ordered.map((entry) => entry.label),
      )
      if (picked === null) return
      const target = ordered.find((entry) => entry.label === picked)
      if (target === undefined) return
      const switched = (await clients.loop.call('checkoutSession', {
        sessionId,
        nodeId: target.node.id,
      })) as { activeLeaf: string; records: number }
      ctx.set({
        type: 'block.append', kind: 'system',
        text: zh
          ? `已切换到分支节点 ${switched.activeLeaf}（共 ${switched.records} 条记录）`
          : `Checked out node ${switched.activeLeaf} (${switched.records} records)`,
      })
    } catch (error) {
      ctx.setError(messageOf(error))
    }
  }

  return {
    handlePermissionsCommand,
    handleRenameCommand,
    handleSearchCommand,
    handleTreeCommand,
  }
}
