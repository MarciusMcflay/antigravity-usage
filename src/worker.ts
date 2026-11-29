import type { OrcaWorkerApi } from 'orca/worker'
import { fetchAntigravityStatus, type FetchStatusResult } from './daemon.ts'
import type { QuotaSnapshot, UsageState } from './protocol.ts'
import { buildStatusBarState, isQuotaSnapshot, parseUserStatus } from './quota.ts'

export const STORAGE_KEY = 'lastSnapshot'
export const STATUS_BAR_ID = 'ag-usage'
export const POLL_INTERVAL_MS = 2 * 60 * 1000

export interface WorkerDeps {
  fetchStatus: (options: { signal?: AbortSignal }) => Promise<FetchStatusResult>
  now: () => number
  pollIntervalMs: number
  timeZone?: string
}

export type WorkerModule = {
  default: (orca: OrcaWorkerApi) => void
  deactivate: () => void
  [key: string]: unknown
}

async function readCachedSnapshot(orca: OrcaWorkerApi): Promise<QuotaSnapshot | null> {
  try {
    const raw = await orca.storage.get(STORAGE_KEY)
    return isQuotaSnapshot(raw) ? raw : null
  } catch {
    return null
  }
}

export function createWorker(overrides: Partial<WorkerDeps> = {}): WorkerModule {
  const deps: WorkerDeps = {
    fetchStatus: (opts) => fetchAntigravityStatus({ signal: opts.signal }),
    now: () => Date.now(),
    pollIntervalMs: POLL_INTERVAL_MS,
    timeZone: overrides.timeZone,
    ...overrides
  }

  let timer: ReturnType<typeof setInterval> | null = null
  let controller: AbortController | null = null
  let active = false

  function cleanup(): void {
    active = false
    if (timer !== null) {
      clearInterval(timer)
      timer = null
    }
    if (controller !== null) {
      controller.abort()
      controller = null
    }
  }

  function activate(orca: OrcaWorkerApi): void {
    cleanup()
    active = true
    controller = new AbortController()

    let currentState: UsageState | null = null
    let inFlight: Promise<UsageState> | null = null

    async function runRefresh(): Promise<UsageState> {
      const signal = controller?.signal
      const result = await deps.fetchStatus({ signal })
      const nowMs = deps.now()

      let nextState: UsageState
      if (result.ok) {
        const snapshot = parseUserStatus(result.data, nowMs)
        try {
          await orca.storage.set(STORAGE_KEY, snapshot)
        } catch {
          // Storage failure should not prevent reporting the fetched snapshot.
        }
        nextState = {
          status: 'open',
          snapshot,
          checkedAt: nowMs
        }
      } else {
        const cached = await readCachedSnapshot(orca)
        nextState = {
          status: 'closed',
          snapshot: cached,
          checkedAt: nowMs,
          ...(result.reason !== 'closed' ? { error: result.reason } : {})
        }
      }

      currentState = nextState

      if (!active) return nextState

      const bar = buildStatusBarState(nextState, nowMs, deps.timeZone)
      try {
        await orca.host.call('statusBar.update', {
          id: STATUS_BAR_ID,
          icon: 'rocket',
          text: bar.text,
          tone: bar.tone,
          tooltip: bar.tooltip
        })
      } catch {
        // Ignore if status bar is temporarily unavailable on non-desktop hosts.
      }

      if (active) {
        try {
          orca.panels.post('usage.updated', nextState)
        } catch {
          // Ignore post errors while shutting down.
        }
      }

      return nextState
    }

    function refresh(): Promise<UsageState> {
      if (inFlight) return inFlight
      inFlight = runRefresh().finally(() => {
        inFlight = null
      })
      return inFlight
    }

    orca.panels.handle('usage.get', async () => {
      if (inFlight) return await inFlight
      if (currentState) return currentState
      return await refresh()
    })

    orca.panels.handle('usage.refresh', async () => {
      return await refresh()
    })

    void refresh().catch(() => {
      // Errors are reflected in UsageState; keep startup resilient.
    })

    timer = setInterval(() => {
      if (!active) return
      void refresh().catch(() => {
        // Periodic poll errors are handled inside runRefresh.
      })
    }, deps.pollIntervalMs)
    timer.unref?.()
  }

  return {
    default: activate,
    deactivate: cleanup
  }
}

const defaultWorker = createWorker()

export default function activate(orca: OrcaWorkerApi): void {
  defaultWorker.default(orca)
}

export function deactivate(): void {
  defaultWorker.deactivate()
}
