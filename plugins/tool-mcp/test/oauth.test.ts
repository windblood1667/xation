import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  buildAuthorizationUrl,
  clearOAuthToken,
  exchangeAuthorizationCode,
  generatePkce,
  isTokenExpired,
  loadOAuthToken,
  resolveOAuthHeader,
  saveOAuthToken,
} from '../oauth.ts'

test('MCP OAuth PKCE generates valid S256 pair and authorization URL', () => {
  const pkce = generatePkce()
  assert.equal(pkce.method, 'S256')
  assert.ok(pkce.codeVerifier.length >= 43)
  assert.ok(pkce.codeChallenge.length >= 43)

  const url = new URL(
    buildAuthorizationUrl(
      {
        authorizationUrl: 'https://auth.example.test/authorize',
        tokenUrl: 'https://auth.example.test/token',
        clientId: 'xation-cli',
        scope: 'read write',
      },
      {
        state: 'state-123',
        codeChallenge: pkce.codeChallenge,
        redirectUri: 'http://127.0.0.1:43210/callback',
      },
    ),
  )
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('client_id'), 'xation-cli')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(url.searchParams.get('scope'), 'read write')
})

test('MCP OAuth exchanges code, persists token, and auto-refreshes when expired', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'xation-mcp-oauth-'))
  const config = {
    authorizationUrl: 'https://auth.example.test/authorize',
    tokenUrl: 'https://auth.example.test/token',
    clientId: 'xation-cli',
  }
  const now = 1_700_000_000_000

  try {
    const token = await exchangeAuthorizationCode(
      config,
      { code: 'code-1', codeVerifier: 'ver-1', redirectUri: 'http://127.0.0.1/cb' },
      {
        now: () => now,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => ({
            access_token: 'access-1',
            token_type: 'Bearer',
            refresh_token: 'refresh-1',
            expires_in: 120,
          }),
        }),
      },
    )
    saveOAuthToken('github', token, home)
    assert.equal(loadOAuthToken('github', home)?.accessToken, 'access-1')
    assert.equal(isTokenExpired(token, now), false)
    assert.equal(isTokenExpired(token, now + 61_000), true)

    const validHeader = await resolveOAuthHeader('github', config, {
      home,
      now: () => now,
    })
    assert.equal(validHeader, 'Bearer access-1')

    const refreshedHeader = await resolveOAuthHeader('github', config, {
      home,
      now: () => now + 120_000,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'access-2',
          token_type: 'Bearer',
          expires_in: 3600,
        }),
      }),
    })
    assert.equal(refreshedHeader, 'Bearer access-2')
    assert.equal(loadOAuthToken('github', home)?.refreshToken, 'refresh-1')

    clearOAuthToken('github', home)
    assert.equal(loadOAuthToken('github', home), null)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})
