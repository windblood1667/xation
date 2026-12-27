import type { ToolCall, ToolDescriptor, Tools } from './contracts/tool/types.ts'
import { pageTitle, parseSearchResults, stripHtml } from './extract.ts'

const DEFAULT_TIMEOUT_MS = 15_000
const MAX_RESPONSE_BYTES = 1_000_000
const DEFAULT_FETCH_CHARS = 20_000
const MAX_FETCH_CHARS = 100_000
const DEFAULT_SEARCH_LIMIT = 5
const MAX_SEARCH_LIMIT = 10
const MAX_REDIRECTS = 5

export interface WebOptions {
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
  readonly searchUrl?: string
}

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split('.')
  if (parts.length !== 4) return false
  const octets = parts.map((part) => (/^\d+$/.test(part) ? Number(part) : NaN))
  if (octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return false
  const [a = -1, b = -1] = octets
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

function isBlockedHostname(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (isPrivateIpv4(host)) return true
  if (host === '::' || host === '::1') return true
  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return true
  if (host.startsWith('::ffff:')) {
    const mapped = host.slice('::ffff:'.length)
    if (isPrivateIpv4(mapped)) return true
    const hexParts = mapped.split(':')
    if (hexParts.length === 2) {
      const high = Number.parseInt(hexParts[0] ?? '', 16)
      const low = Number.parseInt(hexParts[1] ?? '', 16)
      if (Number.isInteger(high) && Number.isInteger(low)) {
        const ipv4 = `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`
        if (isPrivateIpv4(ipv4)) return true
      }
    }
  }
  return false
}

function parseUrl(raw: string, label: string): URL {
  if (raw.trim().length === 0) {
    throw new Error(`${label}缺少地址。下一步：传一个 http 或 https 地址`)
  }

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`${label}地址无效：${raw}。下一步：使用完整的 http 或 https 地址`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${label}只支持 http 或 https：${url.protocol}。下一步：换成网页地址`)
  }
  if (isBlockedHostname(url.hostname)) {
    throw new Error(`${label}拒绝访问本机或内网地址：${url.hostname}。下一步：换成公网 http 或 https 地址`)
  }
  return url
}

async function readLimited(response: Response, maxBytes: number): Promise<string> {
  if (response.body === null) return response.text()

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  for (;;) {
    const next = await reader.read()
    if (next.done) break
    total += next.value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new Error(`响应超过 ${maxBytes} 字节。下一步：换一个更小的资源，或直接查看原始地址`)
    }
    chunks.push(next.value)
  }

  const joined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    joined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(joined)
}

function boundedInteger(
  value: unknown,
  fallback: number,
  max: number,
): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.max(1, Math.min(max, Math.floor(parsed)))
}

export function createWebTools(options: WebOptions = {}): Tools {
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const searchUrl =
    options.searchUrl ??
    process.env['XATION_SEARCH_URL'] ??
    'https://html.duckduckgo.com/html/'

  async function request(url: URL, label: string): Promise<{ response: Response; body: string }> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      let current = url
      for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        const response = await fetchImpl(current, {
          method: 'GET',
          redirect: 'manual',
          headers: {
            accept: 'text/html,application/json,text/plain;q=0.9,*/*;q=0.5',
            'user-agent': 'Xation/0.0 (+https://xation.dev)',
          },
          signal: controller.signal,
        })
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get('location')
          if (location === null || location.length === 0) {
            throw new Error(`${label}跳转缺少目标地址。下一步：换一个直接可访问的地址`)
          }
          if (hop === MAX_REDIRECTS) {
            throw new Error(`${label}跳转次数过多。下一步：使用最终地址重试`)
          }
          current = parseUrl(new URL(location, current).href, label)
          continue
        }
        const body = await readLimited(response, MAX_RESPONSE_BYTES)
        if (!response.ok) {
          throw new Error(
            `${label}失败（${response.status}）。下一步：检查地址是否可访问，或稍后重试`,
          )
        }
        return { response, body }
      }
      throw new Error(`${label}跳转次数过多。下一步：使用最终地址重试`)
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`${label}超时（${timeoutMs}ms）。下一步：检查网络或缩短响应内容`)
      }
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    list(): readonly ToolDescriptor[] {
      return [
        {
          name: 'web_fetch',
          kind: 'network',
          description: '抓取一个 http/https 网页并把 HTML 转成可读文本',
          parameters: {
            type: 'object',
            properties: {
              url: { type: 'string', description: '要抓取的网页地址' },
              maxChars: { type: 'number', description: '最多返回多少字符，默认 20000' },
            },
            required: ['url'],
          },
        },
        {
          name: 'web_search',
          kind: 'network',
          description: '按关键词搜索网页，返回标题、链接和摘要',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: '搜索关键词' },
              limit: { type: 'number', description: '最多返回多少条结果，默认 5' },
            },
            required: ['query'],
          },
        },
      ]
    },

    async call(call: ToolCall): Promise<string> {
      if (call.name === 'web_fetch') {
        const url = parseUrl(String(call.args['url'] ?? ''), '网页抓取')
        const maxChars = boundedInteger(
          call.args['maxChars'],
          DEFAULT_FETCH_CHARS,
          MAX_FETCH_CHARS,
        )
        const { response, body } = await request(url, '网页抓取')
        const type = (response.headers.get('content-type') ?? '').toLowerCase()
        const isHtml = type.includes('text/html') || type.includes('application/xhtml+xml')
        const isText =
          type.length === 0 ||
          type.startsWith('text/') ||
          type.includes('json') ||
          type.includes('xml') ||
          type.includes('javascript')
        if (!isHtml && !isText) {
          throw new Error(`网页抓取不支持 ${type.split(';')[0] || '二进制'} 内容。下一步：直接下载原始文件再处理`)
        }

        const text = isHtml ? stripHtml(body) : body.trim()
        const title = isHtml ? pageTitle(body) : null
        const clipped = text.length > maxChars ? `${text.slice(0, maxChars)}\n…` : text
        return [
          `URL: ${response.url || url.toString()}`,
          ...(title === null ? [] : [`Title: ${title}`]),
          '',
          clipped || '（页面没有可读文本）',
        ].join('\n')
      }

      if (call.name === 'web_search') {
        const query = String(call.args['query'] ?? '').trim()
        if (query.length === 0) {
          throw new Error('网页搜索需要关键词。下一步：传 query')
        }
        const limit = boundedInteger(
          call.args['limit'],
          DEFAULT_SEARCH_LIMIT,
          MAX_SEARCH_LIMIT,
        )
        const base = parseUrl(searchUrl, '网页搜索')
        const url = new URL(base)
        url.searchParams.set('q', query)
        const { response, body } = await request(url, '网页搜索')
        const results = parseSearchResults(body, limit, response.url || base.toString())
        if (results.length === 0) return `没有找到与“${query}”匹配的网页`

        return results
          .map((entry, index) =>
            [
              `${index + 1}. ${entry.title}`,
              `   ${entry.url}`,
              ...(entry.snippet.length === 0 ? [] : [`   ${entry.snippet}`]),
            ].join('\n'),
          )
          .join('\n\n')
      }

      throw new Error(`没有这个联网工具：${call.name}。下一步：用 web_fetch 或 web_search`)
    },
  }
}
