import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

export function localAddress(prefix: string): string {
  if (process.platform === 'win32') {
    const suffix = Math.random().toString(16).slice(2)
    return `\\\\.\\pipe\\xation-${prefix}-${process.pid}-${suffix}`
  }

  const dir = process.env['XDG_RUNTIME_DIR'] ?? path.join(os.homedir(), '.xation', 'run')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })

  const suffix = Math.random().toString(16).slice(2)
  return path.join(dir, `xation-${prefix}-${process.pid}-${suffix}.sock`)
}

export function listenOn(server: net.Server, address: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(address, () => {
      server.removeListener('error', reject)
      resolve()
    })
  })
}

export function connectEndpoint(endpoint: string): Promise<net.Socket> {
  if (endpoint.startsWith('tcp:')) {
    const address = endpoint.slice('tcp:'.length)
    const index = address.lastIndexOf(':')
    return dial(address.slice(0, index), Number(address.slice(index + 1)))
  }

  if (endpoint.startsWith('unix:')) {
    return dial(endpoint.slice('unix:'.length))
  }

  return dial(endpoint)
}

export function dial(address: string, port?: number): Promise<net.Socket> {
  if (port === undefined && address.startsWith('tcp:')) {
    const rest = address.slice('tcp:'.length)
    const index = rest.lastIndexOf(':')
    return dial(rest.slice(0, index), Number(rest.slice(index + 1)))
  }

  return new Promise((resolve, reject) => {
    const socket = port === undefined ? net.connect(address) : net.connect(port, address)

    socket.once('error', reject)
    socket.once('connect', () => {
      socket.removeListener('error', reject)
      resolve(socket)
    })
  })
}

export function removeSocket(address: string): void {
  if (process.platform === 'win32') return
  try {
    fs.unlinkSync(address)
  } catch {
    // 已经不存在就算了
  }
}
