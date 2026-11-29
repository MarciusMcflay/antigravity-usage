import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import { discoverLiveHubs, fetchAntigravityStatus, type FetchStatusResult } from './daemon.ts'
import { createWorker, STATUS_BAR_ID, STORAGE_KEY } from './worker.ts'

const NOW = Date.parse('2026-11-29T22:00:00Z')
const SECRET_CSRF = 'csrf-super-secret-token-1234'

function sampleOpenPayload() {
  return {
    userStatus: {
      name: 'Private User',
      email: 'private@example.com',
      planStatus: { planInfo: { planName: 'Pro' } },
      cascadeModelConfigData: {
        clientModelConfigs: [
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
          },
          {
            label: 'Claude Opus 5.5 (High)',
            quotaInfo: { remainingFraction: 1, resetTime: '2026-11-30T02:39:52Z' }
          },
          {
            label: 'Claude Sonnet 5.5 (Medium)',
            quotaInfo: { remainingFraction: 1, resetTime: '2026-11-30T02:39:52Z' }
          },
          {
            label: 'GPT-OSS 120B (Medium)',
            quotaInfo: { remainingFraction: 1, resetTime: '2026-11-30T02:39:52Z' }
          }
        ]
      }
    }
  }
}

describe('worker', () => {
  test('Antigravity open: fetches quota, saves sanitized snapshot, updates status bar and posts to panels', async () => {
    const host = mockHost()
    const mod = createWorker({
      fetchStatus: async () => ({ ok: true, data: sampleOpenPayload() }),
      now: () => NOW,
      timeZone: 'America/Sao_Paulo',
      pollIntervalMs: 120_000
    })

    const worker = await mountWorker(mod, { host })
    try {
      const state = await worker.request('usage.get')
      assert.equal(state.status, 'open')
      assert.equal(state.snapshot?.planName, 'Pro')
      assert.equal(state.snapshot?.groups.length, 2)
      assert.equal(state.snapshot?.groups[0].usedPercent, 67)
      assert.equal(state.snapshot?.groups[0].name, 'Gemini 4 + Flash')
      assert.equal(state.snapshot?.groups[1].usedPercent, 0)
      assert.equal(state.snapshot?.groups[1].name, 'Claude 5.5 + GPT-OSS')

      const updates = host.callsOf('statusBar.update')
      assert.ok(updates.length >= 1)
      const lastUpdate = updates[updates.length - 1] as Record<string, unknown>
      assert.equal(lastUpdate.id, STATUS_BAR_ID)
      assert.equal(lastUpdate.text, '▰▰▰▰▱▱ 67% 2h51m')
      assert.equal(lastUpdate.tone, 'success')
      assert.equal(
        lastUpdate.tooltip,
        'Gemini 4 + Flash: 67% usado · reseta 21:50\nClaude 5.5 + GPT-OSS: 0% usado · reseta 23:39'
      )

      // Stored snapshot must exist and contain no PII
      const stored = host.data().storage[STORAGE_KEY]
      assert.ok(stored)
      const storedJson = JSON.stringify(stored)
      assert.equal(storedJson.includes('Private User'), false)
      assert.equal(storedJson.includes('private@example.com'), false)

      assert.ok(worker.posts.some((p) => p.event === 'usage.updated'))
      assert.deepEqual(worker.refusals, [])
    } finally {
      await worker.deactivate()
    }
  })

  test('Antigravity closed: falls back to last stored snapshot and sets neutral AG — in status bar', async () => {
    const cachedAt = Date.parse('2026-11-29T21:15:00Z')
    const cachedSnapshot = {
      planName: 'Pro',
      fetchedAt: cachedAt,
      groups: [
        {
          id: 'g1',
          name: 'Gemini 4 + Flash',
          usedPercent: 82,
          resetAtMs: Date.parse('2026-11-30T00:50:59Z'),
          models: ['Gemini 4 Neon (High)']
        }
      ]
    }

    const host = mockHost({ storage: { [STORAGE_KEY]: cachedSnapshot } })
    const mod = createWorker({
      fetchStatus: async () => ({ ok: false, reason: 'closed' }),
      now: () => NOW,
      timeZone: 'America/Sao_Paulo'
    })

    const worker = await mountWorker(mod, { host })
    try {
      const state = await worker.request('usage.get')
      assert.equal(state.status, 'closed')
      assert.equal(state.error, undefined)
      assert.deepEqual(state.snapshot, cachedSnapshot)

      const updates = host.callsOf('statusBar.update')
      const lastUpdate = updates[updates.length - 1] as Record<string, unknown>
      assert.equal(lastUpdate.text, '▱▱▱▱▱▱ —')
      assert.equal(lastUpdate.tone, 'neutral')
      assert.match(String(lastUpdate.tooltip), /Antigravity fechado — último valor às 18:15/)
      assert.deepEqual(worker.refusals, [])
    } finally {
      await worker.deactivate()
    }
  })

  test('response without quotaInfo: treats models as sem dados (null), never 0%', async () => {
    const host = mockHost()
    const mod = createWorker({
      fetchStatus: async () => ({
        ok: true,
        data: {
          userStatus: {
            planStatus: { planInfo: { planName: 'Pro' } },
            cascadeModelConfigData: {
              clientModelConfigs: [{ label: 'Gemini 4 Neon (High)' }]
            }
          }
        }
      }),
      now: () => NOW,
      timeZone: 'America/Sao_Paulo'
    })

    const worker = await mountWorker(mod, { host })
    try {
      const state = await worker.request('usage.get')
      assert.equal(state.status, 'open')
      assert.equal(state.snapshot?.groups[0].usedPercent, null)

      const updates = host.callsOf('statusBar.update')
      const lastUpdate = updates[updates.length - 1] as Record<string, unknown>
      assert.equal(lastUpdate.text, '▱▱▱▱▱▱ —')
      assert.equal(lastUpdate.tone, 'neutral')
      assert.deepEqual(worker.refusals, [])
    } finally {
      await worker.deactivate()
    }
  })

  test('timeout: marks closed with error=timeout, preserves cached snapshot, and supports manual refresh', async () => {
    let calls = 0
    const responses: FetchStatusResult[] = [
      { ok: false, reason: 'timeout' },
      { ok: true, data: sampleOpenPayload() }
    ]

    const host = mockHost()
    const mod = createWorker({
      fetchStatus: async () => responses[Math.min(calls++, responses.length - 1)],
      now: () => NOW,
      timeZone: 'America/Sao_Paulo'
    })

    const worker = await mountWorker(mod, { host })
    try {
      const first = await worker.request('usage.get')
      assert.equal(first.status, 'closed')
      assert.equal(first.error, 'timeout')
      assert.equal(first.snapshot, null)

      const refreshed = await worker.request('usage.refresh')
      assert.equal(refreshed.status, 'open')
      assert.equal(refreshed.snapshot?.groups[0].usedPercent, 67)
      assert.deepEqual(worker.refusals, [])
    } finally {
      await worker.deactivate()
    }
  })
})

describe('daemon discovery and fetch', () => {
  test('reads hub_*.json across daemon dirs, skips dead PIDs, sends CSRF header, and never leaks token', async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-usage-test-'))
    try {
      const d1 = path.join(tmpHome, '.gemini', 'antigravity', 'daemon')
      const d2 = path.join(tmpHome, '.gemini', 'antigravity-cli', 'daemon')
      fs.mkdirSync(d1, { recursive: true })
      fs.mkdirSync(d2, { recursive: true })

      // Dead PID in first dir
      fs.writeFileSync(
        path.join(d1, 'hub_11111.json'),
        JSON.stringify({ pid: 999991, httpPort: 11111, csrfToken: 'dead-token' })
      )
      // Live PID in second dir
      fs.writeFileSync(
        path.join(d2, 'hub_22222.json'),
        JSON.stringify({ pid: 424242, httpPort: 22222, csrfToken: SECRET_CSRF })
      )

      const hubs = discoverLiveHubs({
        homeDir: tmpHome,
        isPidAlive: (pid) => pid === 424242
      })
      assert.equal(hubs.length, 1)
      assert.equal(hubs[0].httpPort, 22222)

      let capturedUrl = ''
      let capturedToken = ''
      const res = await fetchAntigravityStatus({
        homeDir: tmpHome,
        isPidAlive: (pid) => pid === 424242,
        fetchImpl: async (url, init) => {
          capturedUrl = String(url)
          const headers = init?.headers as Record<string, string>
          capturedToken = headers['X-Codeium-Csrf-Token']
          return new Response(JSON.stringify(sampleOpenPayload()), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          })
        }
      })

      assert.equal(res.ok, true)
      assert.equal(
        capturedUrl,
        'http://127.0.0.1:22222/exa.language_server_pb.LanguageServerService/GetUserStatus'
      )
      assert.equal(capturedToken, SECRET_CSRF)

      // Timeout case does not leak CSRF token
      const timeoutRes = await fetchAntigravityStatus({
        homeDir: tmpHome,
        isPidAlive: (pid) => pid === 424242,
        timeoutMs: 25,
        fetchImpl: async (_url, init) =>
          await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('timed out')
              err.name = 'TimeoutError'
              reject(err)
            })
          })
      })
      assert.deepEqual(timeoutRes, { ok: false, reason: 'timeout' })
      assert.equal(JSON.stringify(timeoutRes).includes(SECRET_CSRF), false)
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true })
    }
  })
})
