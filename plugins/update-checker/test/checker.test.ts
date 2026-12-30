import assert from 'node:assert/strict'
import test from 'node:test'

import {
  compareVersions,
  createUpdateChecker,
  SETTING_UPDATE_CHECK,
  type FetchResponse,
  type SettingsClient,
} from '../checker.ts'

function memorySettings(initial: Record<string, string> = {}): SettingsClient & {
  values: Record<string, string>
} {
  const values: Record<string, string> = { ...initial }
  return {
    values,
    async call(method: string, payload?: unknown) {
      const input = (payload ?? {}) as { key?: string; value?: string }
      if (method === 'get') return input.key ? (values[input.key] ?? null) : null
      if (method === 'set' && input.key) {
        values[input.key] = input.value ?? ''
        return true
      }
      return null
    },
  }
}

function jsonResponse(body: unknown, status = 200): FetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body
    },
  }
}

test('compareVersions handles v-prefix, patch, and prerelease', () => {
  assert.ok(compareVersions('v0.2.0', '0.1.9') > 0)
  assert.equal(compareVersions('v0.1.0', '0.1.0'), 0)
  assert.ok(compareVersions('0.1.0-alpha.1', '0.1.0') < 0)
  assert.ok(compareVersions('0.1.0', '0.1.0-rc.1') > 0)
})

test('config.update.check.on detects newer release and checksum url', async () => {
  const settings = memorySettings({ [SETTING_UPDATE_CHECK]: 'true' })
  const checker = createUpdateChecker(settings, {
    currentVersion: '0.1.0',
    now: () => 1234,
    fetcher: async () =>
      jsonResponse({
        tag_name: 'v0.2.0',
        html_url: 'https://github.com/windblood1667/xation/releases/tag/v0.2.0',
        body: 'First line\nSecond line\nThird line\nFourth line',
        assets: [
          {
            name: 'SHA256SUMS.txt',
            browser_download_url:
              'https://github.com/windblood1667/xation/releases/download/v0.2.0/SHA256SUMS.txt',
          },
        ],
      }),
  })

  const result = await checker.check()
  assert.equal(result.status, 'update-available')
  assert.equal(result.latestVersion, '0.2.0')
  assert.equal(result.checkedAt, 1234)
  assert.equal(
    result.checksumUrl,
    'https://github.com/windblood1667/xation/releases/download/v0.2.0/SHA256SUMS.txt',
  )
  assert.equal(result.notes, 'First line\nSecond line\nThird line')
})

test('config.update.check.off skips network unless forced', async () => {
  const settings = memorySettings({ [SETTING_UPDATE_CHECK]: 'false' })
  let calls = 0
  const checker = createUpdateChecker(settings, {
    currentVersion: '0.1.0',
    fetcher: async () => {
      calls += 1
      return jsonResponse({ tag_name: 'v0.1.0' })
    },
  })

  const disabled = await checker.check()
  assert.equal(disabled.status, 'disabled')
  assert.equal(calls, 0)

  const forced = await checker.check({ force: true })
  assert.equal(forced.status, 'up-to-date')
  assert.equal(calls, 1)
})

test('reports HTTP and malformed payload errors cleanly', async () => {
  const settings = memorySettings()
  const httpChecker = createUpdateChecker(settings, {
    currentVersion: '0.1.0',
    fetcher: async () => jsonResponse({}, 503),
  })
  const httpResult = await httpChecker.check()
  assert.equal(httpResult.status, 'error')
  assert.match(httpResult.error ?? '', /503/)

  const badChecker = createUpdateChecker(settings, {
    currentVersion: '0.1.0',
    fetcher: async () => jsonResponse({ not_a_version: true }),
  })
  const badResult = await badChecker.check()
  assert.equal(badResult.status, 'error')
  assert.match(badResult.error ?? '', /版本号/)
})

test('respects caller AbortSignal and setEnabled persistence', async () => {
  const settings = memorySettings()
  const checker = createUpdateChecker(settings, {
    currentVersion: '0.1.0',
    fetcher: async (_url, init) => {
      await new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const err = new Error('aborted')
          err.name = 'AbortError'
          reject(err)
        })
      })
      return jsonResponse({ tag_name: 'v0.2.0' })
    },
  })

  const controller = new AbortController()
  setTimeout(() => controller.abort(), 10)
  await assert.rejects(() => checker.check({}, controller.signal), (err: Error) => {
    return err.name === 'AbortError'
  })

  const updated = await checker.setEnabled(false)
  assert.equal(updated.enabled, false)
  assert.equal(settings.values[SETTING_UPDATE_CHECK], 'false')
  assert.equal((await checker.status()).enabled, false)
})
