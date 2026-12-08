export interface Prices {
  readonly inputPerMillion: number
  readonly outputPerMillion: number
}

function amount(value: string | undefined, fallback: string | undefined): number {
  const parsed = Number(value ?? fallback ?? '')
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

export function pricesFrom(
  environment: NodeJS.ProcessEnv = process.env,
  stored: Record<string, string> = {},
): Prices {
  return {
    inputPerMillion: amount(environment['XATION_PRICE_INPUT'], stored['model.priceInput']),
    outputPerMillion: amount(environment['XATION_PRICE_OUTPUT'], stored['model.priceOutput']),
  }
}

export function costOf(inputTokens: number, outputTokens: number, prices: Prices): number {
  return (
    (Math.max(0, inputTokens) / 1_000_000) * prices.inputPerMillion +
    (Math.max(0, outputTokens) / 1_000_000) * prices.outputPerMillion
  )
}

export function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0.0000'
  return `$${value.toFixed(value < 0.01 ? 6 : 4)}`
}
