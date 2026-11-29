import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel.tsx'
import type { UsageState } from './protocol.ts'

const NOW = Date.parse('2026-11-29T22:00:00Z')

const open: UsageState = {
  status: 'open',
  checkedAt: NOW,
  snapshot: {
    planName: 'Pro',
    fetchedAt: NOW,
    groups: [
      { id: 'g1', name: 'Gemini 4 + Flash', usedPercent: 67, resetAtMs: Date.parse('2026-11-30T00:50:59Z'), models: ['Gemini 4 Neon', 'Gemini 3.8 Flash'] },
      { id: 'g2', name: 'Claude 5.5 + GPT-OSS', usedPercent: null, resetAtMs: null, models: ['Claude Opus 5.5'] }
    ]
  }
}

test('shows groups, usage and a no-data group, then refreshes', async () => {
  let calls = 0
  const host = mockHost({
    requests: {
      'usage.get': () => open,
      'usage.refresh': () => {
        calls += 1
        return open
      }
    }
  })
  const view = await mount(panel, { host })
  assert.ok(JSON.stringify(view.tree()).includes('Gemini 4 + Flash'))
  assert.ok(view.find({ text: '67% usado' }))
  assert.ok(view.find({ text: 'sem dados' }))
  await view.press({ text: 'Atualizar agora' })
  assert.equal(calls, 1)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('closed Antigravity without cache asks to open it', async () => {
  const closed: UsageState = { status: 'closed', snapshot: null, checkedAt: NOW }
  const host = mockHost({ requests: { 'usage.get': () => closed, 'usage.refresh': () => closed } })
  const view = await mount(panel, { host })
  assert.ok(JSON.stringify(view.tree()).includes('Antigravity fechado'))
  await view.post('usage.updated', open)
  assert.ok(JSON.stringify(view.tree()).includes('Gemini 4 + Flash'))
  await view.unmount()
})
