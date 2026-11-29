import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DAEMON_SUBDIRS = [
  path.join('.gemini', 'antigravity', 'daemon'),
  path.join('.gemini', 'antigravity-cli', 'daemon'),
  path.join('.gemini', 'antigravity-ide', 'daemon')
] as const

const HUB_FILE_RE = /^hub_.*\.json$/
const DEFAULT_TIMEOUT_MS = 5_000
const STATUS_ENDPOINT = '/exa.language_server_pb.LanguageServerService/GetUserStatus'
const STATUS_REQUEST_BODY = JSON.stringify({
  metadata: { ideName: 'antigravity', extensionName: 'antigravity', locale: 'en' }
})

export interface HubDescriptor {
  pid: number
  httpPort: number
  csrfToken: string
}

export type FetchStatusResult =
  | { ok: true; data: unknown }
  | { ok: false; reason: 'closed' | 'timeout' | 'error' }

export interface DiscoverOptions {
  homeDir?: string
  isPidAlive?: (pid: number) => boolean
}

export interface FetchStatusOptions extends DiscoverOptions {
  timeoutMs?: number
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

export function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    return code === 'EPERM'
  }
}

function parseHubFile(filePath: string): HubDescriptor | null {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown
    if (typeof raw !== 'object' || raw === null) return null
    const rec = raw as Record<string, unknown>
    const pid = rec.pid
    const httpPort = rec.httpPort
    const csrfToken = rec.csrfToken
    if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return null
    if (
      typeof httpPort !== 'number' ||
      !Number.isInteger(httpPort) ||
      httpPort <= 0 ||
      httpPort > 65535
    ) {
      return null
    }
    if (typeof csrfToken !== 'string' || csrfToken.length === 0) return null
    return { pid, httpPort, csrfToken }
  } catch {
    return null
  }
}

export function discoverLiveHubs(options: DiscoverOptions = {}): HubDescriptor[] {
  const homeDir = options.homeDir ?? os.homedir()
  const isPidAlive = options.isPidAlive ?? defaultIsPidAlive
  const hubs: HubDescriptor[] = []
  const seenPorts = new Set<number>()

  for (const subdir of DAEMON_SUBDIRS) {
    const dirPath = path.join(homeDir, subdir)
    let entries: string[]
    try {
      entries = fs.readdirSync(dirPath)
    } catch {
      continue
    }

    const hubFiles = entries.filter((name) => HUB_FILE_RE.test(name)).sort()
    for (const fileName of hubFiles) {
      const hub = parseHubFile(path.join(dirPath, fileName))
      if (!hub) continue
      if (seenPorts.has(hub.httpPort)) continue
      if (!isPidAlive(hub.pid)) continue
      seenPorts.add(hub.httpPort)
      hubs.push(hub)
    }
  }

  return hubs
}

function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const name = (err as { name?: unknown }).name
  return name === 'AbortError' || name === 'TimeoutError'
}

export async function fetchAntigravityStatus(
  options: FetchStatusOptions = {}
): Promise<FetchStatusResult> {
  const hubs = discoverLiveHubs(options)
  if (hubs.length === 0) {
    return { ok: false, reason: 'closed' }
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const fetchImpl = options.fetchImpl ?? fetch
  let sawTimeout = false
  let sawNonTimeoutError = false

  for (const hub of hubs) {
    if (options.signal?.aborted) {
      return { ok: false, reason: 'error' }
    }

    const timeoutController = new AbortController()
    const timeoutSignal = timeoutController.signal
    const timer = setTimeout(() => timeoutController.abort(), timeoutMs)
    const combinedSignal = options.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal

    try {
      const response = await fetchImpl(`http://127.0.0.1:${hub.httpPort}${STATUS_ENDPOINT}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Codeium-Csrf-Token': hub.csrfToken
        },
        body: STATUS_REQUEST_BODY,
        signal: combinedSignal
      })

      if (!response.ok) {
        sawNonTimeoutError = true
        continue
      }

      const data: unknown = await response.json()
      return { ok: true, data }
    } catch (err) {
      if (options.signal?.aborted) {
        return { ok: false, reason: 'error' }
      }
      if (timeoutSignal.aborted || isAbortOrTimeoutError(err)) {
        sawTimeout = true
      } else {
        sawNonTimeoutError = true
      }
    } finally {
      clearTimeout(timer)
    }
  }

  if (sawTimeout && !sawNonTimeoutError) {
    return { ok: false, reason: 'timeout' }
  }
  return { ok: false, reason: 'error' }
}
