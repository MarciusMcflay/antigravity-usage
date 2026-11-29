// `orca plugin check` renders the panel once per scenario with the worker on a fresh host.
import { defineCheck } from 'orca/testing'

export default defineCheck({
  fresh: {},
  cached: {
    storage: {
      lastSnapshot: {
        planName: 'Pro',
        fetchedAt: 1_795_000_000_000,
        groups: [
          { id: 'g1', name: 'Gemini 4 + Flash', usedPercent: 67, resetAtMs: 1_795_010_000_000, models: ['Gemini 4 Neon'] }
        ]
      }
    }
  }
})
