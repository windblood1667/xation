const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

export interface SearchResult {
  readonly title: string
  readonly url: string
  readonly snippet: string
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X')) {
      const code = Number.parseInt(name.slice(2), 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    if (name.startsWith('#')) {
      const code = Number.parseInt(name.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[name.toLowerCase()] ?? whole
  })
}

export function stripHtml(html: string): string {
  const withoutBlocks = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
  const spaced = withoutBlocks
    .replace(/<(?:br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/(?:p|div|section|article|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  return decodeEntities(spaced)
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line, index, lines) => line.length > 0 || (index > 0 && lines[index - 1]?.length !== 0))
    .join('\n')
    .trim()
}

export function pageTitle(html: string): string | null {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  if (match === null) return null
  const title = decodeEntities(match[1] ?? '').replace(/\s+/g, ' ').trim()
  return title.length > 0 ? title : null
}

function absoluteResultUrl(raw: string, base: string): string | null {
  const decoded = decodeEntities(raw).trim()
  if (decoded.length === 0) return null

  try {
    const normalized = decoded.startsWith('//') ? `https:${decoded}` : decoded
    const url = new URL(normalized, base)
    const redirect = url.searchParams.get('uddg')
    const target = redirect === null ? url : new URL(redirect)
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return null
    return target.toString()
  } catch {
    // 搜索结果里的坏链接直接跳过，不影响其余结果。
    return null
  }
}

export function parseSearchResults(
  html: string,
  limit: number,
  baseUrl: string,
): SearchResult[] {
  const anchors: Array<{ index: number; end: number; href: string; title: string }> = []
  const anchor = /<a\b[^>]*class=["'][^"']*\bresult__a\b[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi

  for (const match of html.matchAll(anchor)) {
    anchors.push({
      index: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
      href: match[1] ?? '',
      title: stripHtml(match[2] ?? '').replace(/\s+/g, ' ').trim(),
    })
  }

  const results: SearchResult[] = []
  const seen = new Set<string>()

  for (let index = 0; index < anchors.length && results.length < limit; index += 1) {
    const current = anchors[index]
    if (current === undefined) continue
    const url = absoluteResultUrl(current.href, baseUrl)
    if (url === null || seen.has(url) || current.title.length === 0) continue

    const nextStart = anchors[index + 1]?.index ?? html.length
    const block = html.slice(current.end, Math.min(nextStart, current.end + 20_000))
    const snippetMatch =
      /class=["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|span)>/i.exec(block)
    const snippet = stripHtml(snippetMatch?.[1] ?? '').replace(/\s+/g, ' ').trim()

    seen.add(url)
    results.push({ title: current.title, url, snippet })
  }

  return results
}
