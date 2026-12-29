import assert from 'node:assert/strict'
import test from 'node:test'

import { approvalPrompt } from '../approval.ts'

test('status line preview approval matches requested format and 3 choices', () => {
  const prompt = approvalPrompt(
    {
      id: 'a1',
      tool: 'config_configure',
      kind: 'execute',
      reason: 'policy ask',
      args: {
        target: 'statusline',
        reason: 'Make status line cleaner',
        changes: { items: ['model', 'context'], separator: ' | ', showMode: true },
      },
    },
    'en',
    {
      mode: 'manual',
      model: 'gpt-test',
      contextPct: 42,
      cwd: '~/repo',
    },
  )

  assert.match(prompt.question, /^Xation is going to configure your \*\*status line\*\* to this preview\. Approve\?/)
  assert.match(prompt.question, /Reason: Make status line cleaner/)
  assert.match(prompt.question, /manual\s+gpt-test \| ctx 42%/)
  assert.deepEqual(prompt.options, ["Yes, it's good", 'Change something of it', 'No, refuse'])
  assert.deepEqual(prompt.values, ['allow', 'change', 'deny'])
})

test('theme, settings, rollback, and plugin approvals render concise previews', () => {
  const theme = approvalPrompt(
    {
      id: 'a2',
      tool: 'config_configure',
      kind: 'execute',
      reason: 'ask',
      args: {
        target: 'theme',
        reason: 'Softer accent',
        changes: { name: 'soft-dark', colors: { accent: '#99aaff' }, activate: true },
      },
    },
    'zh-CN',
  )
  assert.match(theme.question, /主题/)
  assert.match(theme.question, /原因：Softer accent/)
  assert.match(theme.question, /soft-dark/)
  assert.deepEqual(theme.values, ['allow', 'change', 'deny'])

  const plugin = approvalPrompt(
    {
      id: 'a3',
      tool: 'plugin_manage',
      kind: 'execute',
      reason: 'ask',
      args: {
        action: 'reload',
        name: 'tool-web',
        reason: 'Apply update',
      },
    },
    'en',
  )
  assert.match(plugin.question, /plugin \(reload\)/)
  assert.match(plugin.question, /target: tool-web/)
})
