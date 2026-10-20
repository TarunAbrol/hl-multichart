import type { Candle, CoinInfo, Interval, MetaAndAssetCtxs, PerpDex, RawCandle } from './types'

/**
 * REST base. In the browser we hit the API directly (Hyperliquid sends permissive CORS headers).
 * If that ever gets blocked, point this at a Vite proxy path (see vite.config.ts) via VITE_HL_INFO_URL.
 */
const INFO_URL: string =
  (typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string> }).env?.VITE_HL_INFO_URL) ||
  'https://api.hyperliquid.xyz/info'

export const WS_URL = 'wss://api.hyperliquid.xyz/ws'

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

// ---------------------------------------------------------------------------------------------
// Rate limiting. Hyperliquid allows 1200 "weight" per minute per IP across all REST calls:
// most info requests weigh 20, candleSnapshot weighs 20 + 1 per 60 candles returned.
// We keep a client-side token bucket a bit below that so a cold grid of 60 coins queues
// instead of blowing the limit, and we back off + retry automatically on 429.
// ---------------------------------------------------------------------------------------------
const BUDGET_PER_MINUTE = 1000
const BUCKET_CAPACITY = 600 // max burst before we start pacing
const PENALTY_MS_ON_429 = 15_000
const MAX_RETRIES = 4

type LimiterListener = (pausedUntil: number) => void

// All windows of this site (main, pop-outs, grid) share one IP, so they share one bucket,
// persisted in localStorage. Races between windows are tolerable: worst case a few extra weight.
const LIMITER_KEY = 'hl-multichart:ratelimit'
interface LimiterSnapshot {
  tokens: number
  last: number
  pausedUntil: number
}
function loadSnapshot(): LimiterSnapshot | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(LIMITER_KEY)
    if (!raw) return null
    const s = JSON.parse(raw) as Partial<LimiterSnapshot>
    if (typeof s.tokens !== 'number' || typeof s.last !== 'number') return null
    return { tokens: s.tokens, last: s.last, pausedUntil: typeof s.pausedUntil === 'number' ? s.pausedUntil : 0 }
  } catch {
    return null
  }
}
function saveSnapshot(s: LimiterSnapshot) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LIMITER_KEY, JSON.stringify(s))
  } catch {
    /* ignore */
  }
}

class WeightLimiter {
  private tokens = BUCKET_CAPACITY
  private last = Date.now()
  private pausedUntil = 0
  private queue: Array<{ weight: number; resolve: () => void }> = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private listeners = new Set<LimiterListener>()

  onPause(fn: LimiterListener): () => void {
    this.listeners.add(fn)
    fn(this.pausedUntil)
    return () => this.listeners.delete(fn)
  }

  get pauseEndsAt(): number {
    return this.pausedUntil > Date.now() ? this.pausedUntil : 0
  }

  private refill() {
    const now = Date.now()
    // adopt the shared state if another window spent tokens / got penalized since we last looked
    const shared = loadSnapshot()
    if (shared && shared.last <= now + 1000) {
      if (shared.last >= this.last) {
        this.tokens = Math.min(this.tokens, shared.tokens)
        this.last = shared.last
      }
      if (shared.pausedUntil > this.pausedUntil) {
        this.pausedUntil = shared.pausedUntil
        for (const fn of this.listeners) fn(this.pausedUntil)
      }
    }
    this.tokens = Math.min(BUCKET_CAPACITY, this.tokens + ((now - this.last) / 60_000) * BUDGET_PER_MINUTE)
    this.last = now
    saveSnapshot({ tokens: this.tokens, last: this.last, pausedUntil: this.pausedUntil })
  }

  /** Resolves when `weight` can be spent without exceeding the budget. FIFO. */
  take(weight: number): Promise<void> {
    return new Promise((resolve) => {
      this.queue.push({ weight, resolve })
      this.pump()
    })
  }

  /** Called on a 429: drain the bucket and hold every request for a cool-down. */
  penalize(ms = PENALTY_MS_ON_429) {
    this.refill()
    this.tokens = 0
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms)
    saveSnapshot({ tokens: this.tokens, last: this.last, pausedUntil: this.pausedUntil })
    for (const fn of this.listeners) fn(this.pausedUntil)
    this.pump()
  }

  private pump() {
    if (this.timer) return
    this.refill()
    const now = Date.now()
    while (this.queue.length) {
      const head = this.queue[0]
      if (now < this.pausedUntil) break
      if (this.tokens < head.weight) break
      this.tokens -= head.weight
      this.queue.shift()
      head.resolve()
    }
    saveSnapshot({ tokens: this.tokens, last: this.last, pausedUntil: this.pausedUntil })
    if (this.queue.length) {
      const head = this.queue[0]
      const needTokensMs = Math.max(0, ((head.weight - this.tokens) / BUDGET_PER_MINUTE) * 60_000)
      const pauseMs = Math.max(0, this.pausedUntil - now)
      const wait = Math.max(50, Math.min(60_000, Math.max(needTokensMs, pauseMs)))
      this.timer = setTimeout(() => {
        this.timer = null
        this.pump()
      }, wait)
    } else if (this.pausedUntil && now >= this.pausedUntil) {
      this.pausedUntil = 0
      for (const fn of this.listeners) fn(0)
    }
  }
}

export const rateLimiter = new WeightLimiter()

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(t)
      reject(new DOMException('Aborted', 'AbortError'))
    })
  })
}

async function postInfo<T>(body: unknown, signal?: AbortSignal, weight = 20): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    await rateLimiter.take(weight)
    const res = await fetch(INFO_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    if (res.ok) return (await res.json()) as T
    const text = await res.text().catch(() => '')
    if (res.status === 429 && attempt < MAX_RETRIES) {
      const retryAfter = Number(res.headers.get('retry-after'))
      const penalty = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : PENALTY_MS_ON_429 * (attempt + 1)
      rateLimiter.penalize(penalty)
      await sleep(penalty + Math.random() * 500, signal)
      continue
    }
    if (res.status === 429) throw new ApiError('Rate limited by Hyperliquid (429); will retry automatically', 429)
    throw new ApiError(`Hyperliquid info ${res.status}: ${text.slice(0, 200)}`, res.status)
  }
}

/** `dex` = '' selects the main perp dex; builder-deployed (HIP-3) dexes are listed by `fetchPerpDexs`. */
export async function fetchMetaAndAssetCtxs(dex = '', signal?: AbortSignal): Promise<MetaAndAssetCtxs> {
  // weight 20 (default)
  return postInfo<MetaAndAssetCtxs>(dex ? { type: 'metaAndAssetCtxs', dex } : { type: 'metaAndAssetCtxs' }, signal)
}

/** Builder-deployed perp dexes (equities, commodities, FX, indices...). First element of the raw list is null (= main dex). */
export async function fetchPerpDexs(signal?: AbortSignal): Promise<PerpDex[]> {
  const raw = await postInfo<Array<{ name: string; fullName?: string } | null>>({ type: 'perpDexs' }, signal)
  if (!Array.isArray(raw)) return []
  return raw.filter((d): d is { name: string; fullName?: string } => !!d && typeof d.name === 'string').map((d) => ({ name: d.name, fullName: d.fullName ?? d.name }))
}

export function splitCoin(name: string): { dex: string; symbol: string } {
  const i = name.indexOf(':')
  return i === -1 ? { dex: '', symbol: name } : { dex: name.slice(0, i), symbol: name.slice(i + 1) }
}

export function parseUniverse([meta, ctxs]: MetaAndAssetCtxs): CoinInfo[] {
  return meta.universe.map((u, i) => {
    const c = ctxs[i]
    const markPx = num(c?.markPx)
    const openInterest = num(c?.openInterest)
    const { dex, symbol } = splitCoin(u.name)
    return {
      coin: u.name,
      dex,
      symbol,
      szDecimals: u.szDecimals,
      maxLeverage: u.maxLeverage,
      markPx,
      prevDayPx: num(c?.prevDayPx),
      dayNtlVlm: num(c?.dayNtlVlm),
      openInterest,
      openInterestUsd: openInterest * markPx,
      funding: num(c?.funding),
      isDelisted: !!u.isDelisted,
    }
  })
}

/**
 * Full perp universe across the main dex and every builder dex. One request per dex
 * (weight 20 each), so this is refreshed on a slow timer, not per render.
 */
export async function fetchUniverse(
  signal?: AbortSignal,
  opts: { knownDexes?: PerpDex[]; onlyDexes?: Set<string> } = {},
): Promise<{ coins: CoinInfo[]; dexes: PerpDex[] }> {
  const [main, dexes] = await Promise.all([
    fetchMetaAndAssetCtxs('', signal),
    opts.knownDexes ? Promise.resolve(opts.knownDexes) : fetchPerpDexs(signal).catch(() => [] as PerpDex[]),
  ])
  const wanted = opts.onlyDexes ? dexes.filter((d) => opts.onlyDexes!.has(d.name)) : dexes
  const others = await Promise.all(
    wanted.map((d) =>
      fetchMetaAndAssetCtxs(d.name, signal)
        .then(parseUniverse)
        .catch(() => [] as CoinInfo[]),
    ),
  )
  return { coins: parseUniverse(main).concat(...others), dexes }
}

export function parseCandle(r: RawCandle): Candle {
  return { time: r.t, open: num(r.o), high: num(r.h), low: num(r.l), close: num(r.c), volume: num(r.v) }
}

/** Raw candleSnapshot. Docs: only the most recent 5000 candles are available; weight 20 + 1 per 60 candles. */
export async function fetchCandleSnapshot(
  coin: string,
  interval: Interval,
  startTime: number,
  endTime: number,
  signal?: AbortSignal,
): Promise<Candle[]> {
  const expected = Math.max(1, Math.ceil((endTime - startTime) / INTERVAL_MS_API[interval]))
  const raw = await postInfo<RawCandle[]>(
    { type: 'candleSnapshot', req: { coin, interval, startTime, endTime } },
    signal,
    20 + Math.ceil(Math.min(expected, 5000) / 60),
  )
  if (!Array.isArray(raw)) throw new ApiError(`Unexpected candleSnapshot response for ${coin}`, 0)
  return raw.map(parseCandle).sort((a, b) => a.time - b.time)
}

export async function fetchAllMids(signal?: AbortSignal): Promise<Record<string, string>> {
  return postInfo<Record<string, string>>({ type: 'allMids' }, signal, 2)
}

const M = 60_000
const INTERVAL_MS_API: Record<Interval, number> = {
  '1m': M, '3m': 3 * M, '5m': 5 * M, '15m': 15 * M, '30m': 30 * M,
  '1h': 60 * M, '2h': 120 * M, '4h': 240 * M, '8h': 480 * M, '12h': 720 * M,
  '1d': 1440 * M, '3d': 4320 * M, '1w': 10080 * M, '1M': 43200 * M,
}

function num(s: string | null | undefined): number {
  if (s == null) return NaN
  const n = Number(s)
  return Number.isFinite(n) ? n : NaN
}
