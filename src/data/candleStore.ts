import { fetchCandleSnapshot } from './api'
import { Semaphore } from './concurrency'
import { INTERVAL_MS, getPreset, resolveRange, type RangeId } from './ranges'
import type { Candle, Interval } from './types'

export interface CandleEntry {
  coin: string
  rangeId: RangeId
  interval: Interval
  /** Full history since first fetch, kept sorted and live-appended. Trim with `visibleCandles`. */
  candles: Candle[]
  loading: boolean
  error: string | null
  fetchedAt: number
  /** earliest time we have (or are fetching) history from; never trimmed below this */
  historyFrom: number
  extending: boolean
}

/** API only serves the most recent 5000 candles per interval. */
const MAX_CANDLES = 5000

type Listener = () => void

const DEFAULT_CONCURRENCY = 3

function key(coin: string, rangeId: RangeId): string {
  return `${coin}|${rangeId}`
}

/**
 * In-memory candle cache keyed by coin+range (interval is implied by the range preset).
 * - Concurrency-limited fetches (default 3 at a time).
 * - De-duplicates in-flight requests.
 * - Incremental backfill: if the entry is stale (e.g. tab slept), only the gap is fetched.
 * - Live updates: `applyMid` extends/updates the last candle of every cached entry for that coin.
 */
export class CandleStore {
  private entries = new Map<string, CandleEntry>()
  private inflight = new Map<string, Promise<CandleEntry>>()
  private listeners = new Map<string, Set<Listener>>()
  private sem: Semaphore

  constructor(concurrency = DEFAULT_CONCURRENCY) {
    this.sem = new Semaphore(concurrency)
  }

  get(coin: string, rangeId: RangeId): CandleEntry | undefined {
    return this.entries.get(key(coin, rangeId))
  }

  subscribe(coin: string, rangeId: RangeId, fn: Listener): () => void {
    const k = key(coin, rangeId)
    let set = this.listeners.get(k)
    if (!set) {
      set = new Set()
      this.listeners.set(k, set)
    }
    set.add(fn)
    return () => {
      set!.delete(fn)
      if (set!.size === 0) this.listeners.delete(k)
    }
  }

  private emit(k: string) {
    const set = this.listeners.get(k)
    if (set) for (const fn of set) fn()
  }

  /** Index of the rebase candle: the candle containing the range start (or the first one after it). */
  baseIndex(entry: CandleEntry, now = Date.now()): number {
    const { start } = resolveRange(entry.rangeId, now)
    const cs = entry.candles
    // candles are sorted; find first index >= start
    let lo = 0
    let hi = cs.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (cs[mid].time < start) lo = mid + 1
      else hi = mid
    }
    // include the candle that contains `start` if it exists (so the rebase point is the true range start)
    if (lo > 0 && cs[lo - 1].time + INTERVAL_MS[entry.interval] > start) lo--
    return Math.min(lo, Math.max(0, cs.length - 1))
  }

  /** Candles within the currently-resolved window for this preset (from the rebase candle onwards). */
  visibleCandles(entry: CandleEntry, now = Date.now()): Candle[] {
    const i = this.baseIndex(entry, now)
    return i === 0 ? entry.candles : entry.candles.slice(i)
  }

  /**
   * Prepend older history (one preset-duration further back) so the chart can be scrolled/zoomed
   * left. The rebase point stays at the range start. No-op while loading, or past the API limit.
   */
  extendBack(coin: string, rangeId: RangeId): Promise<void> {
    const k = key(coin, rangeId)
    const e = this.entries.get(k)
    if (!e || e.extending || e.loading || e.candles.length === 0 || e.candles.length >= MAX_CANDLES) return Promise.resolve()
    const preset = getPreset(rangeId)
    const step = INTERVAL_MS[e.interval]
    const span = preset.durationMs ?? 24 * 60 * 60 * 1000
    const to = e.candles[0].time
    const from = Math.max(to - span, to - (MAX_CANDLES - e.candles.length) * step)
    if (from >= to) return Promise.resolve()
    e.extending = true
    e.historyFrom = Math.min(e.historyFrom, from)
    return this.sem
      .run(() => fetchCandleSnapshot(coin, e.interval, from, to - 1))
      .then((older) => {
        const cut = older.filter((c) => c.time < to)
        if (cut.length) e.candles = cut.concat(e.candles)
      })
      .catch(() => {
        /* extension failures are non-fatal; the range itself is intact */
      })
      .finally(() => {
        e.extending = false
        this.emit(k)
      })
  }

  /**
   * Ensure the entry covers [rangeStart, now]. Returns the cached entry immediately when it is
   * fresh; otherwise fetches (full or gap) through the concurrency limiter.
   */
  ensure(coin: string, rangeId: RangeId, force = false): Promise<CandleEntry> {
    const k = key(coin, rangeId)
    const existing = this.inflight.get(k)
    if (existing) return existing

    const now = Date.now()
    const { start, interval } = resolveRange(rangeId, now)
    const step = INTERVAL_MS[interval]
    let entry = this.entries.get(k)

    if (entry && !force && entry.error == null) {
      const last = entry.candles[entry.candles.length - 1]
      const first = entry.candles[0]
      const fresh = last && now - last.time < 2 * step
      const covers = first && first.time <= start + step
      if (fresh && covers) return Promise.resolve(entry)
    }

    if (!entry) {
      entry = { coin, rangeId, interval, candles: [], loading: true, error: null, fetchedAt: 0, historyFrom: start, extending: false }
      this.entries.set(k, entry)
    } else {
      entry.loading = true
      entry.error = null
    }
    this.emit(k)

    const e = entry
    const lastTime = e.candles.length ? e.candles[e.candles.length - 1].time : undefined
    const needsFullFetch = force || lastTime == null || (e.candles[0]?.time ?? Infinity) > start + step
    const fetchStart = needsFullFetch ? start : lastTime!

    const p = this.sem
      .run(() => fetchCandleSnapshot(coin, interval, fetchStart, Date.now()))
      .then((fetched) => {
        if (needsFullFetch) {
          e.candles = fetched
          e.historyFrom = start
        } else {
          // merge: replace overlapping tail, append the rest
          const cut = e.candles.findIndex((c) => c.time >= fetchStart)
          e.candles = (cut === -1 ? e.candles : e.candles.slice(0, cut)).concat(fetched)
        }
        // drop history far outside the window to keep memory bounded (never below explicitly loaded history)
        const keepFrom = Math.min(start - 10 * step, e.historyFrom)
        if (e.candles.length && e.candles[0].time < keepFrom) {
          const i = e.candles.findIndex((c) => c.time >= keepFrom)
          if (i > 0) e.candles = e.candles.slice(i)
        }
        e.fetchedAt = Date.now()
        e.loading = false
        e.error = e.candles.length === 0 ? 'No candles in range' : null
        return e
      })
      .catch((err: unknown) => {
        e.loading = false
        e.error = err instanceof Error ? err.message : String(err)
        return e
      })
      .finally(() => {
        this.inflight.delete(k)
        this.emit(k)
      })

    this.inflight.set(k, p)
    return p
  }

  /**
   * Apply a live price to every cached entry for `coin`: update the current candle's close
   * (and high/low), or open a new candle when the interval has rolled over.
   * Returns the keys that changed (callers throttle notifications).
   */
  applyMid(coin: string, px: number, now = Date.now()): void {
    if (!Number.isFinite(px)) return
    for (const e of this.entries.values()) {
      if (e.coin !== coin || e.candles.length === 0) continue
      const step = INTERVAL_MS[e.interval]
      const last = e.candles[e.candles.length - 1]
      const bucket = Math.floor(now / step) * step
      if (bucket > last.time) {
        // fill any skipped buckets flat so the line has no holes
        for (let t = last.time + step; t < bucket; t += step) {
          e.candles.push({ time: t, open: last.close, high: last.close, low: last.close, close: last.close, volume: 0 })
        }
        e.candles.push({ time: bucket, open: px, high: px, low: px, close: px, volume: 0 })
      } else if (bucket === last.time) {
        last.close = px
        if (px > last.high) last.high = px
        if (px < last.low) last.low = px
      }
    }
  }

  /** Apply an authoritative candle from the `candle` WS channel. */
  applyCandle(coin: string, interval: Interval, candle: Candle): void {
    for (const e of this.entries.values()) {
      if (e.coin !== coin || e.interval !== interval || e.candles.length === 0) continue
      const last = e.candles[e.candles.length - 1]
      if (candle.time === last.time) {
        e.candles[e.candles.length - 1] = candle
      } else if (candle.time > last.time) {
        e.candles.push(candle)
      }
    }
  }

  /** Notify listeners for every entry of these coins (used by throttled live-update loop). */
  notifyCoins(coins: Iterable<string>): void {
    const set = new Set(coins)
    for (const [k, e] of this.entries) if (set.has(e.coin)) this.emit(k)
  }

  presetOf(rangeId: RangeId) {
    return getPreset(rangeId)
  }

  clear(): void {
    this.entries.clear()
  }
}

export const candleStore = new CandleStore()
