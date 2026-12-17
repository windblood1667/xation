import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createWebTools } from '../web.ts'

function fakeFetch(handler: (url: string) => Response): typeof fetch {
  return async (input) => handler(String(input))
}

test('web_fetch: 把 HTML 转成可读文本并去掉脚本样式', async () => {
  const tools = createWebTools({
    fetchImpl: fakeFetch(
      () =>
        new Response(
          '<html><head><title>测试 &amp; 页面</title><style>.x{color:red}</style></head>' +
            '<body><script>alert(1)</script><h1>标题</h1><p>第一段&nbsp;内容</p></body></html>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
        ),
    ),
  })
  const text = await tools.call({
    name: 'web_fetch',
    args: { url: 'https://example.test/page' },
  })

  assert.match(text, /Title: 测试 & 页面/)
  assert.match(text, /标题/)
  assert.match(text, /第一段 内容/)
  assert.doesNotMatch(text, /alert|color:red/)
})

test('web_fetch: 拒绝非网页协议并说明下一步', async () => {
  const tools = createWebTools()
  await assert.rejects(
    async () => tools.call({ name: 'web_fetch', args: { url: 'file:///etc/passwd' } }),
    /只支持 http 或 https/,
  )
})

test('web_fetch: 非 2xx 响应给出可读错误', async () => {
  const tools = createWebTools({
    fetchImpl: fakeFetch(
      () =>
        new Response('missing', {
          status: 404,
          headers: { 'content-type': 'text/plain' },
        }),
    ),
  })
  await assert.rejects(
    async () =>
      tools.call({ name: 'web_fetch', args: { url: 'https://example.test/missing' } }),
    /网页抓取失败（404）/,
  )
})

test('web_search: 解析标题、跳转链接和摘要', async () => {
  let seen = ''
  const html = [
    '<div class="result results_links">',
    '<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa">Example &amp; One</a>',
    '<a class="result__snippet">First <b>snippet</b></a>',
    '</div>',
    '<div class="result results_links">',
    '<a class="result__a" href="https://example.org/b">Second</a>',
    '<div class="result__snippet">Second snippet</div>',
    '</div>',
  ].join('')

  const tools = createWebTools({
    searchUrl: 'https://search.test/html/',
    fetchImpl: fakeFetch((url) => {
      seen = url
      return new Response(html, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      })
    }),
  })
  const text = await tools.call({
    name: 'web_search',
    args: { query: 'xation test', limit: 2 },
  })

  assert.match(seen, /[?&]q=xation\+test(?:&|$)/)
  assert.match(text, /1\. Example & One/)
  assert.match(text, /https:\/\/example\.com\/a/)
  assert.match(text, /First snippet/)
  assert.match(text, /2\. Second/)
  assert.match(text, /https:\/\/example\.org\/b/)
})

test('web_search: 空查询被拒绝', async () => {
  const tools = createWebTools()
  await assert.rejects(
    async () => tools.call({ name: 'web_search', args: { query: '   ' } }),
    /需要关键词/,
  )
})
