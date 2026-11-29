import { assert, describe, test } from 'orca/testing'
import {
  buildGroupName,
  buildStatusBarState,
  formatLocalTime,
  formatResetCountdown,
  formatResetSummary,
  getUsageTone,
  isQuotaSnapshot,
  parseUserStatus
} from './quota.ts'
import type { UsageState } from './protocol.ts'

describe('getUsageTone', () => {
  test('maps used percentage ranges to Orca tones', () => {
    assert.equal(getUsageTone(null), 'neutral')
    assert.equal(getUsageTone(0), 'success')
    assert.equal(getUsageTone(69), 'success')
    assert.equal(getUsageTone(70), 'warning')
    assert.equal(getUsageTone(89), 'warning')
    assert.equal(getUsageTone(90), 'danger')
    assert.equal(getUsageTone(100), 'danger')
  })
})

describe('formatResetCountdown', () => {
  const base = Date.parse('2026-11-29T22:00:00Z')

  test('formats hours and minutes compactly for status bar', () => {
    const reset = Date.parse('2026-11-30T00:50:59Z') // 2h 50m 59s -> 2h51m
    assert.equal(formatResetCountdown(reset, base, 'compact'), '2h51m')
  })

  test('formats hours and minutes with space for panel', () => {
    const reset = Date.parse('2026-11-30T00:50:59Z')
    assert.equal(formatResetCountdown(reset, base, 'spaced'), '2h 51m')
  })

  test('handles exact hours, sub-hour, days, past, and null', () => {
    assert.equal(formatResetCountdown(base + 2 * 3600_000, base, 'compact'), '2h')
    assert.equal(formatResetCountdown(base + 2 * 3600_000, base, 'spaced'), '2h')
    assert.equal(formatResetCountdown(base + 42 * 60_000, base, 'compact'), '42m')
    assert.equal(formatResetCountdown(base + 30_000, base, 'compact'), '1m')
    assert.equal(formatResetCountdown(base + (26 * 60 + 15) * 60_000, base, 'compact'), '1d2h')
    assert.equal(formatResetCountdown(base + 48 * 3600_000, base, 'spaced'), '2d')
    assert.equal(formatResetCountdown(base - 10_000, base, 'compact'), '0m')
    assert.equal(formatResetCountdown(null, base, 'compact'), '')
  })
})

describe('formatLocalTime and formatResetSummary', () => {
  test('formats 24h HH:MM in explicit timezone including midnight', () => {
    const t1 = Date.parse('2026-11-30T00:50:59Z')
    assert.equal(formatLocalTime(t1, 'America/Sao_Paulo'), '21:50')

    const midnight = Date.parse('2026-11-30T03:00:00Z')
    assert.equal(formatLocalTime(midnight, 'America/Sao_Paulo'), '00:00')
  })

  test('builds panel reset summary with countdown and local clock time', () => {
    const now = Date.parse('2026-11-29T22:00:00Z')
    const reset = Date.parse('2026-11-30T00:50:59Z')
    assert.equal(
      formatResetSummary(reset, now, 'America/Sao_Paulo'),
      'reseta em 2h 51m (21:50 horário local)'
    )
    assert.equal(formatResetSummary(null, now, 'America/Sao_Paulo'), null)
  })
})

describe('buildGroupName', () => {
  test('derives concise family names without hardcoded model lists', () => {
    assert.equal(
      buildGroupName([
        'Gemini 4 Neon (High)',
        'Gemini 4 Neon (Medium)',
        'Gemini 4 Carbon (High)',
        'Gemini 4 Argon (Low)',
        'Gemini 4 Hydrogen (XHigh)',
        'Orchestrator (Neon)',
        'Orchestrator (Carbon)',
        'Gemini 3.8 Flash (High)',
        'Gemini 3.8 Flash (Low)'
      ]),
      'Gemini 4 + Flash + Orchestrator'
    )

    assert.equal(
      buildGroupName([
        'Claude Opus 5.5 (Low)',
        'Claude Opus 5.5 (High)',
        'Claude Sonnet 5.5 (Medium)',
        'Claude Sonnet 5.5 (High)',
        'GPT-OSS 120B (Medium)'
      ]),
      'Claude 5.5 + GPT-OSS'
    )
  })

  test('works for arbitrary future model families and single-model groups', () => {
    assert.equal(
      buildGroupName(['Alpha Pro 9 (High)', 'Alpha Mini 9 (Low)', 'Beta 70B (Fast)']),
      'Alpha 9 + Beta'
    )
    assert.equal(buildGroupName(['Delta 2 Ultra (High)']), 'Delta 2 Ultra')
    assert.equal(buildGroupName([]), 'Outros modelos')
  })
})

describe('parseUserStatus', () => {
  const now = Date.parse('2026-11-29T22:00:00Z')

  test('groups models sharing (remainingFraction, resetTime) and strips personal fields', () => {
    const raw = {
      userStatus: {
        name: 'Secret Name',
        email: 'secret@example.com',
        planStatus: { planInfo: { planName: 'Pro' } },
        cascadeModelConfigData: {
          clientModelConfigs: [
            {
              label: 'Claude Opus 5.5 (High)',
              quotaInfo: { remainingFraction: 1, resetTime: '2026-11-30T02:39:52Z' }
            },
            {
              label: 'Claude Sonnet 5.5 (High)',
              quotaInfo: { remainingFraction: 1, resetTime: '2026-11-30T02:39:52Z' }
            },
            {
              label: 'GPT-OSS 120B (Medium)',
              quotaInfo: { remainingFraction: 1, resetTime: '2026-11-30T02:39:52Z' }
            },
            {
              label: 'Gemini 4 Neon (High)',
              quotaInfo: { remainingFraction: 0.33111668, resetTime: '2026-11-30T00:50:59Z' }
            },
            {
              label: 'Gemini 4 Carbon (Low)',
              quotaInfo: { remainingFraction: 0.33111668, resetTime: '2026-11-30T00:50:59Z' }
            },
            {
              label: 'Gemini 3.8 Flash (High)',
              quotaInfo: { remainingFraction: 0.33111668, resetTime: '2026-11-30T00:50:59Z' }
            }
          ]
        }
      }
    }

    const snapshot = parseUserStatus(raw, now)
    assert.equal(snapshot.planName, 'Pro')
    assert.equal(snapshot.fetchedAt, now)
    assert.equal(snapshot.groups.length, 2)

    // Sorted by most used first
    assert.equal(snapshot.groups[0].name, 'Gemini 4 + Flash')
    assert.equal(snapshot.groups[0].usedPercent, 67)
    assert.equal(snapshot.groups[0].resetAtMs, Date.parse('2026-11-30T00:50:59Z'))
    assert.deepEqual(snapshot.groups[0].models, [
      'Gemini 4 Neon (High)',
      'Gemini 4 Carbon (Low)',
      'Gemini 3.8 Flash (High)'
    ])

    assert.equal(snapshot.groups[1].name, 'Claude 5.5 + GPT-OSS')
    assert.equal(snapshot.groups[1].usedPercent, 0)
    assert.equal(snapshot.groups[1].resetAtMs, Date.parse('2026-11-30T02:39:52Z'))

    // Never leaks personal account fields
    const serialized = JSON.stringify(snapshot)
    assert.equal(serialized.includes('Secret Name'), false)
    assert.equal(serialized.includes('secret@example.com'), false)
  })

  test('treats missing quotaInfo or missing remainingFraction as null (sem dados), never 0', () => {
    const raw = {
      userStatus: {
        planStatus: { planInfo: { planName: 'Free' } },
        cascadeModelConfigData: {
          clientModelConfigs: [
            { label: 'Model Without Quota' },
            { label: 'Model Empty Quota', quotaInfo: { resetTime: '2026-11-30T01:00:00Z' } }
          ]
        }
      }
    }

    const snapshot = parseUserStatus(raw, now)
    assert.equal(snapshot.groups.length, 2)
    assert.equal(snapshot.groups[0].usedPercent, null)
    assert.equal(snapshot.groups[1].usedPercent, null)
  })

  test('validates snapshots with isQuotaSnapshot', () => {
    const snapshot = parseUserStatus({ userStatus: {} }, now)
    assert.equal(isQuotaSnapshot(snapshot), true)
    assert.equal(isQuotaSnapshot(null), false)
    assert.equal(isQuotaSnapshot({ groups: 'bad' }), false)
  })
})

describe('buildStatusBarState', () => {
  const now = Date.parse('2026-11-29T22:00:00Z')

  test('formats open state with highest used group and multi-line tooltip', () => {
    const state: UsageState = {
      status: 'open',
      checkedAt: now,
      snapshot: {
        planName: 'Pro',
        fetchedAt: now,
        groups: [
          {
            id: 'g1',
            name: 'Gemini 4 + Flash',
            usedPercent: 67,
            resetAtMs: Date.parse('2026-11-30T00:50:59Z'),
            models: ['Gemini 4 Neon (High)']
          },
          {
            id: 'g2',
            name: 'Claude 5.5 + GPT-OSS',
            usedPercent: 0,
            resetAtMs: Date.parse('2026-11-30T02:39:52Z'),
            models: ['Claude Opus 5.5 (High)']
          }
        ]
      }
    }

    const bar = buildStatusBarState(state, now, 'America/Sao_Paulo')
    assert.equal(bar.text, '▰▰▰▰▱▱ 67% 2h51m')
    assert.equal(bar.tone, 'success')
    assert.equal(
      bar.tooltip,
      'Gemini 4 + Flash: 67% usado · reseta 21:50\nClaude 5.5 + GPT-OSS: 0% usado · reseta 23:39'
    )
  })

  test('uses neutral AG — when closed, preserving cached tooltip context', () => {
    const fetchedAt = Date.parse('2026-11-29T21:15:00Z')
    const state: UsageState = {
      status: 'closed',
      checkedAt: now,
      snapshot: {
        planName: 'Pro',
        fetchedAt,
        groups: [
          {
            id: 'g1',
            name: 'Gemini 4 + Flash',
            usedPercent: 85,
            resetAtMs: Date.parse('2026-11-30T00:50:59Z'),
            models: ['Gemini 4 Neon (High)']
          }
        ]
      }
    }

    const bar = buildStatusBarState(state, now, 'America/Sao_Paulo')
    assert.equal(bar.text, '▱▱▱▱▱▱ —')
    assert.equal(bar.tone, 'neutral')
    assert.match(bar.tooltip, /^Antigravity fechado — último valor às 18:15/)
    assert.match(bar.tooltip, /Gemini 4 \+ Flash: 85% usado/)
  })

  test('uses neutral AG — when all groups lack quotaInfo (sem dados)', () => {
    const state: UsageState = {
      status: 'open',
      checkedAt: now,
      snapshot: {
        planName: 'Pro',
        fetchedAt: now,
        groups: [
          {
            id: 'g1',
            name: 'Model A',
            usedPercent: null,
            resetAtMs: null,
            models: ['Model A']
          }
        ]
      }
    }

    const bar = buildStatusBarState(state, now, 'America/Sao_Paulo')
    assert.equal(bar.text, '▱▱▱▱▱▱ —')
    assert.equal(bar.tone, 'neutral')
    assert.equal(bar.tooltip, 'Model A: sem dados')
  })
})
