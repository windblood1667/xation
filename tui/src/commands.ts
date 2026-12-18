import { copyFor } from './copy.ts'
import type { TuiLanguage } from './copy.ts'

export interface CommandInfo {
  readonly name: string
  readonly description: string
}

const COMMAND_NAMES = [
  '/help',
  '/init',
  '/cd',
  '/clear',
  '/compact',
  '/rewind',
  '/doctor',
  '/autocompact',
  '/recap',
  '/mode',
  '/model',
  '/models',
  '/provider',
  '/connect',
  '/settings',
  '/setup',
  '/tui',
  '/effort',
  '/ls',
  '/read',
  '/write',
  '/attach',
  '/detach',
  '/undo',
  '/transcript',
  '/cost',
  '/context',
  '/usage',
  '/copy',
  '/export',
  '/diff',
  '/skills',
  '/hooks',
  '/agents',
  '/tasks',
  '/history',
  '/plan',
  '/goal',
  '/outline',
  '/permissions',
  '/trust',
  '/market',
  '/job',
  '/plugins',
  '/status',
  '/version',
  '/mcp',
  '/events',
  '/session',
  '/storage',
  '/convert',
  '/sessions',
  '/resume',
  '/config',
] as const

export function commandsFor(language: TuiLanguage = 'en'): readonly CommandInfo[] {
  const descriptions = copyFor(language).commands
  return COMMAND_NAMES.map((name) => ({
    name,
    description: descriptions[name] ?? name,
  }))
}

export function isKnownCommand(token: string): boolean {
  return (COMMAND_NAMES as readonly string[]).includes(token)
}

function commandPrefix(input: string): string | null {
  return /^\/[A-Za-z]*$/.test(input) ? input : null
}

export function matchingCommands(
  input: string,
  language: TuiLanguage = 'en',
): readonly CommandInfo[] {
  if (commandPrefix(input) === null) return []
  return commandsFor(language).filter((command) => command.name.startsWith(input))
}

export function commandSuggestions(
  input: string,
  limit = Number.POSITIVE_INFINITY,
  language: TuiLanguage = 'en',
): readonly CommandInfo[] {
  const matches = matchingCommands(input, language)
  if (matches.length === 0 || isKnownCommand(input)) return []
  return matches.slice(0, limit)
}

export function completeCommand(input: string): string | null {
  const prefix = commandPrefix(input)
  if (prefix === null) return null

  const matches = matchingCommands(prefix)
  if (matches.length === 0) return null
  if (matches.length === 1) return matches[0]?.name === prefix ? null : (matches[0]?.name ?? null)
  if (isKnownCommand(prefix)) return null

  let common = matches[0]?.name ?? prefix
  for (const command of matches) {
    while (common.length > 0 && !command.name.startsWith(common)) common = common.slice(0, -1)
  }

  if (common.length > prefix.length) return common
  return matches[0]?.name ?? null
}
