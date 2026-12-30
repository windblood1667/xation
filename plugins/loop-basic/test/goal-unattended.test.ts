import assert from 'node:assert/strict'
import test from 'node:test'

import { resolveUnattendedApproval } from '../goal.ts'

test('unattended /goal denies risky tool call without pausing until breaker trips', () => {
  const first = resolveUnattendedApproval('shell', null, 0)
  assert.equal(first.allow, false)
  assert.equal(first.pauseGoal, false)
  assert.equal(first.consecutiveCount, 1)

  const second = resolveUnattendedApproval('shell', 'shell', first.consecutiveCount)
  assert.equal(second.allow, false)
  assert.equal(second.pauseGoal, false)
  assert.equal(second.consecutiveCount, 2)

  // Different tool resets consecutive counter so it does not falsely trip the breaker.
  const switched = resolveUnattendedApproval('web_fetch', 'shell', second.consecutiveCount)
  assert.equal(switched.allow, false)
  assert.equal(switched.pauseGoal, false)
  assert.equal(switched.consecutiveCount, 1)

  const third = resolveUnattendedApproval('shell', 'shell', 2)
  assert.equal(third.allow, false)
  assert.equal(third.pauseGoal, true)
  assert.equal(third.consecutiveCount, 3)
})
