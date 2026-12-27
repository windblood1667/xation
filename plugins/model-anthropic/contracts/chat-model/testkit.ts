import assert from 'node:assert/strict'

import type { ModelChunk } from './types.ts'

export const SAMPLE_IMAGE = {
  mimeType: 'image/png' as const,
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=',
  name: 'pixel.png',
}

export function textOf(chunks: readonly ModelChunk[]): string {
  return chunks
    .filter((chunk): chunk is Extract<ModelChunk, { type: 'text' }> => chunk.type === 'text')
    .map((chunk) => chunk.text)
    .join('')
}

export function toolCallsOf(
  chunks: readonly ModelChunk[],
): Array<{ id: string; name: string; args: unknown }> {
  return chunks
    .filter((chunk): chunk is Extract<ModelChunk, { type: 'tool_call' }> => chunk.type === 'tool_call')
    .map((chunk) => chunk.call)
}

export interface Usage {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly contextWindow: number
}

export function usageOf(chunks: readonly ModelChunk[]): Usage | null {
  const usage = chunks.find(
    (chunk): chunk is Extract<ModelChunk, { type: 'usage' }> => chunk.type === 'usage',
  )
  if (usage === undefined) return null
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    contextWindow: usage.contextWindow,
  }
}

export function assertEndsWithDone(chunks: readonly ModelChunk[], reason: string): void {
  assert.deepEqual(chunks.at(-1), { type: 'done', reason })
}
