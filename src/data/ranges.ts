import type { Interval } from './types'

export type RangeId = '1H' | '4H' | '24H' | '3D' | '7D' | '30D' | 'UTC0'

export interface RangePreset {
  id: RangeId
  label: string
  interval: Interval
  /** Duration in ms. Undefined for "since UTC 00:00". */
  durationMs?: number
}

const M = 60_000
const H = 60 * M
const D = 24 * H

export const RANGE_PRESETS: RangePreset[] = [
  { id: '1H', label: '1H', interval: '1m', durationMs: H },
  { id: '4H', label: '4H', interval: '5m', durationMs: 4 * H },
  { id: '24H', label: '24H', interval: '15m', durationMs: D },
  { id: '3D', label: '3D', interval: '1h', durationMs: 3 * D },
  { id: '7D', label: '7D', interval: '1h', durationMs: 7 * D },
  { id: '30D', label: '30D', interval: '4h', durationMs: 30 * D },
  { id: 'UTC0', label: 'UTC 00:00', interval: '5m' },
]

export const INTERVAL_MS: Record<Interval, number> = {
  '1m': M,
  '3m': 3 * M,
  '5m': 5 * M,
  '15m': 15 * M,
  '30m': 30 * M,
  '1h': H,
  '2h': 2 * H,
  '4h': 4 * H,
  '8h': 8 * H,
  '12h': 12 * H,
  '1d': D,
  '3d': 3 * D,
  '1w': 7 * D,
  '1M': 30 * D,
}

export function getPreset(id: RangeId): RangePreset {
  return RANGE_PRESETS.find((p) => p.id === id) ?? RANGE_PRESETS[2]
}

export function utcMidnight(now = Date.now()): number {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

/**
 * Resolve a preset to a concrete [start, end] window. Start is aligned to the interval so
 * the same cache key is produced for the whole candle's lifetime (no refetch each second).
 */
export function resolveRange(id: RangeId, now = Date.now()): { start: number; end: number; interval: Interval } {
  const p = getPreset(id)
  if (p.durationMs == null) {
    return { start: utcMidnight(now), end: now, interval: p.interval }
  }
  const step = INTERVAL_MS[p.interval]
  const start = Math.floor((now - p.durationMs) / step) * step
  return { start, end: now, interval: p.interval }
}
