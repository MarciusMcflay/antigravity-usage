// Right-sidebar panel: Antigravity quota per group, fed by src/worker.ts.
import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  Collapsible,
  Heading,
  plugin,
  Progress,
  read,
  RelativeTime,
  Row,
  set,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import type { QuotaGroup, UsageState } from './protocol.ts'
import { formatResetSummary, getUsageTone } from './quota.ts'

const state = atom<UsageState | null>(null)
const loading = atom(false)

async function load(request: 'usage.get' | 'usage.refresh'): Promise<void> {
  set(loading, true)
  try {
    set(state, await plugin.request(request))
  } catch {
    // Keep the last state; the next worker post or refresh will correct it.
  } finally {
    set(loading, false)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('usage.updated', (payload) => set(state, payload)))
  void load('usage.get')
}

function GroupCard({ group, now }: { group: QuotaGroup; now: number }) {
  const used = group.usedPercent
  const reset = formatResetSummary(group.resetAtMs, now)
  return (
    <Card title={group.name}>
      <Stack gap="sm">
        <Row justify="between">
          <Badge tone={getUsageTone(used)}>{used === null ? 'sem dados' : `${used}% usado`}</Badge>
          <Text muted size="xs">
            {reset ?? 'reset desconhecido'}
          </Text>
        </Row>
        {used !== null ? <Progress label={`${group.name}: ${used}% usado`} labelHidden value={used} /> : null}
        <Collapsible title={`Modelos (${group.models.length})`}>
          <Stack gap="xs">
            {group.models.map((model) => (
              <Text key={model} size="xs" muted>
                {model}
              </Text>
            ))}
          </Stack>
        </Collapsible>
      </Stack>
    </Card>
  )
}

export default function Panel() {
  const current = read(state)
  const busy = read(loading)
  const snapshot = current?.snapshot ?? null
  const now = current?.checkedAt ?? 0

  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading level={2}>Antigravity{snapshot?.planName ? ` · ${snapshot.planName}` : ''}</Heading>
        <Button variant="ghost" size="xs" icon="refresh" disabled={busy} onPress={() => load('usage.refresh')}>
          Atualizar agora
        </Button>
      </Row>

      {current === null ? (
        <Text muted>Carregando…</Text>
      ) : (
        <>
          {current.status === 'closed' ? (
            <Callout tone="warning" title="Antigravity fechado">
              {snapshot ? (
                <Text size="xs">
                  Último valor visto <RelativeTime at={snapshot.fetchedAt} />.
                </Text>
              ) : (
                <Text size="xs">Abra o Antigravity para ler a cota.</Text>
              )}
            </Callout>
          ) : (
            <Text muted size="xs">
              Atualizado <RelativeTime at={current.checkedAt} />
            </Text>
          )}
          {snapshot && snapshot.groups.length > 0 ? (
            snapshot.groups.map((group) => <GroupCard key={group.id} group={group} now={now} />)
          ) : snapshot ? (
            <Text muted>Nenhum grupo de cota retornado.</Text>
          ) : null}
        </>
      )}
    </Stack>
  )
}
