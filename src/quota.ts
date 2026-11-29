import type { QuotaGroup, QuotaSnapshot, UsageState, UsageTone } from './protocol.ts'

export interface StatusBarPresentation {
  text: string
  tone: UsageTone
  tooltip: string
}

const VERSION_TOKEN_RE = /^\d+(?:\.\d+)*$/
const PARAM_SIZE_TOKEN_RE = /^\d+(?:\.\d+)?[BMK]$/i
const TRAILING_PARENS_RE = /\s*\([^)]*\)\s*$/g

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function getUsageTone(usedPercent: number | null): UsageTone {
  if (usedPercent === null || !Number.isFinite(usedPercent)) return 'neutral'
  if (usedPercent >= 90) return 'danger'
  if (usedPercent >= 70) return 'warning'
  return 'success'
}

export function formatResetCountdown(
  resetAtMs: number | null,
  nowMs: number,
  style: 'compact' | 'spaced' = 'compact'
): string {
  if (resetAtMs === null || !Number.isFinite(resetAtMs)) return ''
  const diffMs = resetAtMs - nowMs
  if (diffMs <= 0) return '0m'

  const totalMinutes = Math.ceil(diffMs / 60_000)
  const sep = style === 'spaced' ? ' ' : ''

  if (totalMinutes >= 24 * 60) {
    const days = Math.floor(totalMinutes / (24 * 60))
    const hours = Math.floor((totalMinutes % (24 * 60)) / 60)
    return hours > 0 ? `${days}d${sep}${hours}h` : `${days}d`
  }

  if (totalMinutes >= 60) {
    const hours = Math.floor(totalMinutes / 60)
    const minutes = totalMinutes % 60
    return minutes > 0 ? `${hours}h${sep}${minutes}m` : `${hours}h`
  }

  return `${totalMinutes}m`
}

export function formatLocalTime(timestampMs: number, timeZone?: string): string {
  const formatter = new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(timeZone ? { timeZone } : {})
  })
  return formatter.format(new Date(timestampMs))
}

export function formatResetSummary(
  resetAtMs: number | null,
  nowMs: number,
  timeZone?: string
): string | null {
  if (resetAtMs === null || !Number.isFinite(resetAtMs)) return null
  const countdown = formatResetCountdown(resetAtMs, nowMs, 'spaced')
  const localClock = formatLocalTime(resetAtMs, timeZone)
  return `reseta em ${countdown} (${localClock} horário local)`
}

function stripTrailingParens(label: string): string {
  return label.replace(TRAILING_PARENS_RE, '').trim()
}

function cleanModelTokens(baseName: string): string[] {
  const tokens = baseName.split(/\s+/).filter(Boolean)
  if (tokens.length > 1 && PARAM_SIZE_TOKEN_RE.test(tokens[tokens.length - 1])) {
    return tokens.slice(0, -1)
  }
  return tokens
}

function candidateFamilyKey(tokens: string[]): string {
  if (tokens.length >= 3 && VERSION_TOKEN_RE.test(tokens[1])) {
    return `${tokens[0]} ${tokens[1]}`
  }
  if (tokens.length >= 3 && VERSION_TOKEN_RE.test(tokens[tokens.length - 1])) {
    return `${tokens[0]} ${tokens[tokens.length - 1]}`
  }
  return tokens.join(' ')
}

export function buildGroupName(labels: readonly string[]): string {
  const baseStats = new Map<
    string,
    { tokens: string[]; count: number; firstIndex: number }
  >()

  labels.forEach((rawLabel, index) => {
    const stripped = stripTrailingParens(rawLabel)
    if (!stripped) return
    const tokens = cleanModelTokens(stripped)
    if (tokens.length === 0) return
    const key = tokens.join(' ')
    const existing = baseStats.get(key)
    if (existing) {
      existing.count += 1
    } else {
      baseStats.set(key, { tokens, count: 1, firstIndex: index })
    }
  })

  if (baseStats.size === 0) return 'Outros modelos'

  const byCandidate = new Map<
    string,
    {
      candidateName: string
      members: { name: string; tokens: string[]; count: number; firstIndex: number }[]
    }
  >()

  for (const [name, stat] of baseStats) {
    const key = candidateFamilyKey(stat.tokens)
    const normalizedKey = key.toLowerCase()
    const bucket = byCandidate.get(normalizedKey)
    if (bucket) {
      bucket.members.push({ name, ...stat })
    } else {
      byCandidate.set(normalizedKey, {
        candidateName: key,
        members: [{ name, ...stat }]
      })
    }
  }

  interface FamilyEntry {
    label: string
    brand: string
    tokens: string[]
    totalCount: number
    firstIndex: number
    collapsed: boolean
  }

  const families: FamilyEntry[] = []
  for (const bucket of byCandidate.values()) {
    const totalCount = bucket.members.reduce((sum, m) => sum + m.count, 0)
    const firstIndex = Math.min(...bucket.members.map((m) => m.firstIndex))
    if (bucket.members.length >= 2) {
      const tokens = bucket.candidateName.split(/\s+/)
      families.push({
        label: bucket.candidateName,
        brand: tokens[0].toLowerCase(),
        tokens,
        totalCount,
        firstIndex,
        collapsed: true
      })
    } else {
      const only = bucket.members[0]
      families.push({
        label: only.name,
        brand: only.tokens[0].toLowerCase(),
        tokens: only.tokens,
        totalCount,
        firstIndex,
        collapsed: false
      })
    }
  }

  const primary = families.reduce((best, cur) => {
    if (cur.totalCount !== best.totalCount) return cur.totalCount > best.totalCount ? cur : best
    return cur.firstIndex < best.firstIndex ? cur : best
  }, families[0])
  const primaryBrand = primary.brand

  families.sort((a, b) => {
    if (a.totalCount !== b.totalCount) return b.totalCount - a.totalCount
    const aSame = a.brand === primaryBrand ? 0 : 1
    const bSame = b.brand === primaryBrand ? 0 : 1
    if (aSame !== bSame) return aSame - bSame
    return a.firstIndex - b.firstIndex
  })

  const seenBrands = new Set<string>()
  const emitted: string[] = []
  const seenLabels = new Set<string>()

  for (const family of families) {
    let display = family.label
    if (
      !family.collapsed &&
      family.tokens.length >= 3 &&
      VERSION_TOKEN_RE.test(family.tokens[1]) &&
      seenBrands.has(family.brand)
    ) {
      display = family.tokens.slice(2).join(' ')
    }
    seenBrands.add(family.brand)

    const norm = display.toLowerCase()
    if (!seenLabels.has(norm)) {
      seenLabels.add(norm)
      emitted.push(display)
    }
  }

  if (emitted.length <= 3) return emitted.join(' + ')
  return `${emitted.slice(0, 3).join(' + ')} +${emitted.length - 3}`
}

export function parseUserStatus(raw: unknown, nowMs: number = Date.now()): QuotaSnapshot {
  const root = isRecord(raw) && isRecord(raw.userStatus) ? raw.userStatus : null
  const planStatus = root && isRecord(root.planStatus) ? root.planStatus : null
  const planInfo = planStatus && isRecord(planStatus.planInfo) ? planStatus.planInfo : null
  const planName =
    planInfo && typeof planInfo.planName === 'string' && planInfo.planName.trim().length > 0
      ? planInfo.planName.trim()
      : null

  const configData =
    root && isRecord(root.cascadeModelConfigData) ? root.cascadeModelConfigData : null
  const rawModels =
    configData && Array.isArray(configData.clientModelConfigs)
      ? configData.clientModelConfigs
      : []

  interface Bucket {
    id: string
    usedPercent: number | null
    resetAtMs: number | null
    models: string[]
  }

  const buckets = new Map<string, Bucket>()

  for (const item of rawModels) {
    if (!isRecord(item)) continue
    const label = typeof item.label === 'string' ? item.label.trim() : ''
    if (!label) continue

    const quotaInfo = isRecord(item.quotaInfo) ? item.quotaInfo : null
    const rawRemaining =
      quotaInfo && typeof quotaInfo.remainingFraction === 'number' && Number.isFinite(quotaInfo.remainingFraction)
        ? quotaInfo.remainingFraction
        : null

    const rawResetStr =
      quotaInfo && typeof quotaInfo.resetTime === 'string' ? quotaInfo.resetTime.trim() : ''
    const parsedReset = rawResetStr ? Date.parse(rawResetStr) : Number.NaN
    const resetAtMs = Number.isFinite(parsedReset) ? parsedReset : null

    const usedPercent =
      rawRemaining === null ? null : Math.round(clamp(1 - rawRemaining, 0, 1) * 100)

    const bucketKey =
      rawRemaining === null
        ? `nodata|${rawResetStr}`
        : `frac:${rawRemaining}|${rawResetStr}`

    const existing = buckets.get(bucketKey)
    if (existing) {
      if (!existing.models.includes(label)) {
        existing.models.push(label)
      }
    } else {
      buckets.set(bucketKey, {
        id: bucketKey,
        usedPercent,
        resetAtMs,
        models: [label]
      })
    }
  }

  const groups: QuotaGroup[] = Array.from(buckets.values()).map((bucket) => ({
    id: bucket.id,
    name: buildGroupName(bucket.models),
    usedPercent: bucket.usedPercent,
    resetAtMs: bucket.resetAtMs,
    models: bucket.models
  }))

  groups.sort((a, b) => {
    if (a.usedPercent === null && b.usedPercent !== null) return 1
    if (a.usedPercent !== null && b.usedPercent === null) return -1
    if (a.usedPercent !== null && b.usedPercent !== null && a.usedPercent !== b.usedPercent) {
      return b.usedPercent - a.usedPercent
    }
    if (a.resetAtMs !== null && b.resetAtMs !== null && a.resetAtMs !== b.resetAtMs) {
      return a.resetAtMs - b.resetAtMs
    }
    return a.name.localeCompare(b.name)
  })

  return {
    planName,
    fetchedAt: nowMs,
    groups
  }
}

export function isQuotaSnapshot(value: unknown): value is QuotaSnapshot {
  if (!isRecord(value)) return false
  if (value.planName !== null && typeof value.planName !== 'string') return false
  if (typeof value.fetchedAt !== 'number' || !Number.isFinite(value.fetchedAt)) return false
  if (!Array.isArray(value.groups)) return false
  return value.groups.every(
    (g) =>
      isRecord(g) &&
      typeof g.id === 'string' &&
      typeof g.name === 'string' &&
      (g.usedPercent === null || (typeof g.usedPercent === 'number' && Number.isFinite(g.usedPercent))) &&
      (g.resetAtMs === null || (typeof g.resetAtMs === 'number' && Number.isFinite(g.resetAtMs))) &&
      Array.isArray(g.models) &&
      g.models.every((m) => typeof m === 'string')
  )
}

function formatTooltipLine(group: QuotaGroup, timeZone?: string): string {
  if (group.usedPercent === null) {
    return `${group.name}: sem dados`
  }
  if (group.resetAtMs !== null) {
    return `${group.name}: ${group.usedPercent}% usado · reseta ${formatLocalTime(group.resetAtMs, timeZone)}`
  }
  return `${group.name}: ${group.usedPercent}% usado`
}

const BAR_SEGMENTS = 6

/** Text progress bar, e.g. 67% -> "▰▰▰▰▱▱" (the status bar only draws text and a stock icon). */
export function formatBar(usedPercent: number | null): string {
  const filled =
    usedPercent === null || !Number.isFinite(usedPercent)
      ? 0
      : Math.round((clamp(usedPercent, 0, 100) / 100) * BAR_SEGMENTS)
  return '▰'.repeat(filled) + '▱'.repeat(BAR_SEGMENTS - filled)
}

export function buildStatusBarState(
  state: UsageState,
  nowMs: number = Date.now(),
  timeZone?: string
): StatusBarPresentation {
  if (state.status === 'closed') {
    if (state.snapshot) {
      const lastTime = formatLocalTime(state.snapshot.fetchedAt, timeZone)
      const header = `Antigravity fechado — último valor às ${lastTime}`
      const lines = state.snapshot.groups.map((g) => formatTooltipLine(g, timeZone))
      return {
        text: `${formatBar(null)} —`,
        tone: 'neutral',
        tooltip: lines.length > 0 ? `${header}\n${lines.join('\n')}` : header
      }
    }
    return {
      text: `${formatBar(null)} —`,
      tone: 'neutral',
      tooltip: 'Antigravity fechado'
    }
  }

  const groups = state.snapshot?.groups ?? []
  const tooltipLines = groups.map((g) => formatTooltipLine(g, timeZone))
  const primary = groups.find((g) => g.usedPercent !== null) ?? null

  if (!primary || primary.usedPercent === null) {
    return {
      text: `${formatBar(null)} —`,
      tone: 'neutral',
      tooltip: tooltipLines.length > 0 ? tooltipLines.join('\n') : 'Antigravity: sem dados de cota'
    }
  }

  const countdown = formatResetCountdown(primary.resetAtMs, nowMs, 'compact')
  const bar = formatBar(primary.usedPercent)
  const text = countdown
    ? `${bar} ${primary.usedPercent}% ${countdown}`
    : `${bar} ${primary.usedPercent}%`

  return {
    text,
    tone: getUsageTone(primary.usedPercent),
    tooltip: tooltipLines.join('\n')
  }
}
