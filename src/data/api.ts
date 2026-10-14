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

async function postInfo<T>(body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(INFO_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new ApiError(`Hyperliquid info ${res.status}: ${text.slice(0, 200)}`, res.status)
  }
  return (await res.json()) as T
}

/** `dex` = '' selects the main perp dex; builder-deployed (HIP-3) dexes are listed by `fetchPerpDexs`. */
export async function fetchMetaAndAssetCtxs(dex = '', signal?: AbortSignal): Promise<MetaAndAssetCtxs> {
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
export async function fetchUniverse(signal?: AbortSignal): Promise<{ coins: CoinInfo[]; dexes: PerpDex[] }> {
  const [main, dexes] = await Promise.all([fetchMetaAndAssetCtxs('', signal), fetchPerpDexs(signal).catch(() => [] as PerpDex[])])
  const others = await Promise.all(
    dexes.map((d) =>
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
  const raw = await postInfo<RawCandle[]>(
    { type: 'candleSnapshot', req: { coin, interval, startTime, endTime } },
    signal,
  )
  if (!Array.isArray(raw)) throw new ApiError(`Unexpected candleSnapshot response for ${coin}`, 0)
  return raw.map(parseCandle).sort((a, b) => a.time - b.time)
}

export async function fetchAllMids(signal?: AbortSignal): Promise<Record<string, string>> {
  return postInfo<Record<string, string>>({ type: 'allMids' }, signal)
}

function num(s: string | null | undefined): number {
  if (s == null) return NaN
  const n = Number(s)
  return Number.isFinite(n) ? n : NaN
}
