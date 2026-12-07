import fs from 'node:fs'
import path from 'node:path'

export interface Settings {
  all(): Record<string, string>
  get(input: { key: string }): string | null
  set(input: { key: string; value: string }): boolean
}

export function createSettings(file: string): Settings {
  const target = path.resolve(file)

  function read(): Record<string, string> {
    try {
      return JSON.parse(fs.readFileSync(target, 'utf8')) as Record<string, string>
    } catch {
      return {}
    }
  }

  return {
    all: read,

    get({ key }) {
      return read()[key] ?? null
    },

    set({ key, value }) {
      if (key.trim().length === 0) {
        throw new Error('设置键不能为空。下一步：用一个带点的名字，例如 model.baseUrl')
      }
      const data = read()
      data[key] = value
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
      return true
    },
  }
}
