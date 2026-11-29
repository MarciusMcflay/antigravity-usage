// The panel <-> worker contract, declared once so src/panel.tsx and src/worker.ts stay typed.
export type UsageTone = 'neutral' | 'success' | 'warning' | 'danger'

export type QuotaGroup = {
  id: string
  name: string
  usedPercent: number | null
  resetAtMs: number | null
  models: string[]
}

export type QuotaSnapshot = {
  planName: string | null
  fetchedAt: number
  groups: QuotaGroup[]
}

export type UsageState = {
  status: 'open' | 'closed'
  snapshot: QuotaSnapshot | null
  checkedAt: number
  error?: 'timeout' | 'error'
}

declare module 'orca' {
  interface PluginRequests {
    /** Returns the latest known Antigravity quota state (running an initial fetch if needed). */
    'usage.get': { output: UsageState }
    /** Forces a fresh fetch from the local Antigravity daemon and updates the status bar. */
    'usage.refresh': { output: UsageState }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel whenever the worker refreshes quota state. */
    'usage.updated': UsageState
  }
}
